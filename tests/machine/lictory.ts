import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import {
  createConnections,
  newWebhookSecret,
} from "@lictory/core/code/connections";
import { installCodeLoop } from "@lictory/core/code/loop";
import { PROTOCOL } from "@lictory/core/contracts/protocol";
import * as s from "@lictory/core/db/schema";
import { seedOrganization } from "@lictory/core/domain/organization";
import { executeMutation } from "@lictory/core/domain/service";
import { installFactoryLoop } from "@lictory/core/factory/loop";
import { createRunnerRegistration } from "@lictory/core/factory/runners";
import { answerApproval } from "@lictory/core/factory/sessions";
import { startTask } from "@lictory/core/factory/tasks";
import { setBudget } from "@lictory/core/gateway/budgets";
import {
  addAgent,
  addConnection,
  addUser,
} from "@lictory/core/gateway/gateway.test-helper";
import {
  bodies,
  json,
  openProvider,
} from "@lictory/core/gateway/provider.test-helper";
import {
  onTestFinished,
  until,
} from "@lictory/machine/test/check.test-helper";
import { serve } from "@lictory/machine/test/host.test-helper";
import {
  FAKE_GITHUB_SITE,
  FAKE_GITHUB_TOKEN,
  startFakeGitHub,
} from "../../scripts/e2e-fakes/code-hosts";

// Lictory as it runs in production: its API and its worker, bundled, in Node,
// with a database of their own. Only the code host and the model provider are
// stand-ins.

const root = fileURLToPath(new URL("../..", import.meta.url));
const CREDENTIALS_KEY = "machine-drills-key-0123456789abcdef";

async function openDatabase() {
  const url = new URL(
    process.env.SCHEMA_TEST_DATABASE_URL ??
      "postgresql://lictory:lictory@localhost:5432/postgres",
  );
  const name = `lictory_machine_drills_${crypto.randomUUID().replaceAll("-", "")}`;
  const admin = postgres(url.toString(), {
    max: 1,
    onnotice: () => undefined,
  });
  await admin`CREATE DATABASE ${admin(name)}`;
  url.pathname = `/${name}`;
  const client = postgres(url.toString(), {
    max: 4,
    onnotice: () => undefined,
  });
  const db = drizzle(client, { schema: s });
  await migrate(db, { migrationsFolder: join(root, "drizzle") });
  installFactoryLoop(db);
  installCodeLoop(db);
  return {
    db,
    url: url.toString(),
    async close() {
      await client.end();
      await admin`DROP DATABASE ${admin(name)} WITH (FORCE)`;
      await admin.end();
    },
  };
}
let database: Awaited<ReturnType<typeof openDatabase>>;
let bundles = "";

export async function build() {
  process.env.DELIVERY_CREDENTIALS_KEY = CREDENTIALS_KEY;
  process.env.PLATFORM_URL = "http://127.0.0.1";
  bundles = mkdtempSync(join(tmpdir(), "one-machine-lictory-"));
  symlinkSync(join(root, "node_modules"), join(bundles, "node_modules"));
  for (const app of ["api", "worker"])
    execFileSync(
      "node",
      [join(root, "apps", app, "build.mjs"), join(bundles, app)],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
  database = await openDatabase();
}
export async function clear() {
  rmSync(bundles, { recursive: true, force: true });
  await database.close();
}

async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

// One organization with a project, its repository, an agent and a model
// connection, and the processes that serve it.
export async function openLictory({
  leaseSeconds,
  parkSeconds,
}: {
  leaseSeconds: number;
  parkSeconds: number;
}) {
  const { db } = database;
  const github = await startFakeGitHub(await freePort());
  onTestFinished(() => github.close());
  const fake = async <T>(path: string, body?: object) => {
    const answer = await fetch(`${github.url}/__fake${path}`, {
      method: body ? "POST" : "GET",
      ...(body && { body: JSON.stringify(body) }),
    });
    return (await answer.json()) as T;
  };
  const fullName = "acme/payments";
  const { gitDir, id: externalId } = await fake<{ gitDir: string; id: number }>(
    "/repos",
    { fullName, git: true },
  );
  onTestFinished(() =>
    rmSync(join(gitDir, ".."), { recursive: true, force: true }),
  );
  execFileSync("git", ["-C", gitDir, "config", "http.receivepack", "true"]);
  let away = false;
  const host = await serve(
    join(gitDir, ".."),
    { username: "x-access-token", password: FAKE_GITHUB_TOKEN },
    () => false,
    (_, response) => {
      if (away) response.writeHead(503).end();
      return away;
    },
  );

  const provider = await openProvider(json(200, bodies["anthropic-messages"]));
  onTestFinished(() => provider.close());

  const owner = await addUser(db, "Ada");
  const organizationId = crypto.randomUUID();
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Acme",
    slug: `acme-${organizationId.slice(0, 8)}`,
    createdAt: new Date(),
  });
  await db.insert(s.member).values({
    id: crypto.randomUUID(),
    organizationId,
    userId: owner,
    role: "owner",
    createdAt: new Date(),
  });
  await seedOrganization(db, organizationId);
  const projectId = crypto.randomUUID();
  await executeMutation(
    db,
    { userId: owner },
    {
      protocol: PROTOCOL,
      id: crypto.randomUUID(),
      organizationId,
      command: {
        type: "createProject",
        projectId,
        name: "Payments",
        key: "PAY",
      },
    },
  );
  const { encrypt } = createConnections(db);
  const connectionId = crypto.randomUUID();
  await db.insert(s.codeConnection).values({
    id: connectionId,
    organizationId,
    provider: "github",
    name: "GitHub",
    baseUrl: FAKE_GITHUB_SITE,
    authKind: "token",
    accountLabel: "lictory-bot",
    encryptedCredential: encrypt(organizationId, { token: FAKE_GITHUB_TOKEN }),
    encryptedWebhookSecret: encrypt(organizationId, newWebhookSecret()),
    lastVerifiedAt: new Date(),
    createdById: owner,
  });
  const repositoryId = crypto.randomUUID();
  await db.insert(s.codeRepository).values({
    id: repositoryId,
    organizationId,
    connectionId,
    externalId: String(externalId),
    fullName,
    defaultBranch: "main",
    webUrl: `${FAKE_GITHUB_SITE}/${fullName}`,
    cloneUrl: host.url.replace("host.git", "acme__payments.git"),
    visibility: "private",
    lastSyncedAt: new Date(),
  });
  await db.insert(s.codeRepositoryProject).values({
    organizationId,
    repositoryId,
    projectId,
    linkedById: owner,
    isDefault: true,
  });
  const shop = {
    owner,
    ada: owner,
    bo: owner,
    organizationId,
    projectId,
    runnerId: crypto.randomUUID(),
  };
  const agent = await addAgent(db, shop, {
    model: "big",
    runtimeMode: "auto-accept-edits",
    modelConnectionId: await addConnection(db, shop, provider.url),
  });

  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const env = {
    PATH: process.env.PATH!,
    NODE_ENV: "production",
    DATABASE_URL: database.url,
    PORT: String(port),
    HOST: "127.0.0.1",
    PLATFORM_URL: url,
    SITE_URL: url,
    BETTER_AUTH_SECRET: "machine-drills-only-secret-of-32-characters",
    DELIVERY_CREDENTIALS_KEY: CREDENTIALS_KEY,
    ZERO_QUERY_API_KEY: "machine-drills-zero-key-for-query-only",
    ZERO_MUTATE_API_KEY: "machine-drills-zero-key-for-mutate-only",
    LICTORY_SIGNUP_MODE: "open",
    MODELS_ALLOW_PRIVATE_NETWORKS: "true",
    WORKER_HEALTH_PORT: String(await freePort()),
    MACHINE_LEASE_SECONDS: String(leaseSeconds),
    MACHINE_PARK_SECONDS: String(parkSeconds),
    // Nothing leaves this computer: the registry of the coding agents is
    // closed, and the engine image has the only one that is used.
    E2E_FAKE_ROUTES: JSON.stringify({
      [FAKE_GITHUB_SITE]: github.url,
      "https://registry.npmjs.org": "http://127.0.0.1:1",
    }),
  };
  let log = "";
  const run = (app: "api" | "worker") => {
    const child = spawn(
      "node",
      [
        "--import",
        join(root, "scripts/e2e-fakes/route-fake-sites.ts"),
        "--enable-source-maps",
        join(bundles, app, "index.js"),
      ],
      { env, cwd: bundles, stdio: ["ignore", "pipe", "pipe"] },
    );
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (chunk) => (log += `[${app}] ${String(chunk)}`));
    return child;
  };
  const gone = (child: ChildProcess) =>
    child.exitCode !== null || child.signalCode !== null;
  let api: ChildProcess;
  const start = async () => {
    api = run("api");
    await until(async () => {
      if (gone(api)) throw new Error(log);
      return (await fetch(`${url}/healthz`)).ok;
    }, 30_000);
  };
  await start();
  const worker = run("worker");
  // As when the process is killed: every connection breaks at once.
  const kill = async () => {
    api.kill("SIGKILL");
    await until(() => gone(api));
  };
  onTestFinished(async () => {
    worker.kill("SIGKILL");
    await until(() => gone(worker));
    await kill();
    if (process.env.LICTORY_E2E_LOG) console.log(log);
  });

  const own = <T extends typeof s.sessionAttempt | typeof s.agentSessionEvent>(
    table: T,
    id: string,
  ) =>
    and(eq(table.organizationId, organizationId), eq(table.sessionId, id));
  const events = (id: string) =>
    db
      .select()
      .from(s.agentSessionEvent)
      .where(own(s.agentSessionEvent, id))
      .orderBy(asc(s.agentSessionEvent.sequence));
  return {
    url,
    db,
    gitDir,
    agent,
    provider,
    kill,
    start,
    host: (there: boolean) => void (away = !there),
    pulls: () =>
      fake<{ head: string; sha: string; title: string }[]>(
        `/repos/${fullName}/pulls`,
      ),
    async invite() {
      const { token } = await createRunnerRegistration(
        db,
        owner,
        organizationId,
        { personal: false, machine: true },
      );
      return token;
    },
    async task(steps: object[]) {
      const { session } = await startTask(
        db,
        { userId: owner },
        {
          mutationId: crypto.randomUUID(),
          organizationId,
          agentId: agent.id,
          title: "Fix the rounding",
          prompt: `Do this.\n\n\`\`\`steps\n${JSON.stringify(steps)}\n\`\`\``,
        },
      );
      return session.id;
    },
    async session(id: string) {
      const [row] = await db
        .select()
        .from(s.agentSession)
        .where(eq(s.agentSession.id, id));
      return row!;
    },
    // With the name of the machine each of them ran on.
    attempts: (id: string) =>
      db
        .select({
          id: s.sessionAttempt.id,
          state: s.sessionAttempt.state,
          cause: s.sessionAttempt.cause,
          machine: s.runner.name,
        })
        .from(s.sessionAttempt)
        .innerJoin(s.runner, eq(s.runner.id, s.sessionAttempt.runnerId))
        .where(own(s.sessionAttempt, id))
        .orderBy(asc(s.sessionAttempt.generation)),
    events,
    async answer(id: string, decision: "approve" | "deny") {
      const [asked] = await db
        .select()
        .from(s.agentApproval)
        .where(
          and(
            eq(s.agentApproval.sessionId, id),
            eq(s.agentApproval.status, "pending"),
          ),
        );
      await answerApproval(
        db,
        { userId: owner, agent: null },
        { organizationId, sessionId: id, approvalId: asked!.id, decision },
      );
    },
    budget: (limitTokens: number) =>
      setBudget(db, owner, { organizationId, period: "day", limitTokens }),
  };
}
export type Lictory = Awaited<ReturnType<typeof openLictory>>;
