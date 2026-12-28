import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createHmac } from "node:crypto";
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
import { once } from "node:events";
import { WebSocket } from "ws";
import { ORCHESTRATION_PROTOCOL } from "@lictory/machine/engine/protocol";
import { sessionCookie } from "@lictory/core/lib/session-cookie";
import { createRunnerRegistration } from "@lictory/core/factory/runners";
import {
  answerApproval,
  continueSession,
  sendSessionMessage,
} from "@lictory/core/factory/sessions";
import { uploadSessionFile } from "@lictory/core/factory/session-files";
import { startSessionOnItem } from "@lictory/core/factory/start-on-item";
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
import { onTestFinished, until } from "@lictory/machine/test/check.test-helper";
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

const server =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const dbName = () =>
  `lictory_machine_drills_${crypto.randomUUID().replaceAll("-", "")}`;
const template = dbName();
const admin = postgres(server, { max: 3, onnotice: () => undefined });
const connect = (name: string) => {
  const url = new URL(server);
  url.pathname = `/${name}`;
  const client = postgres(url.toString(), {
    max: 4,
    onnotice: () => undefined,
  });
  return { url: url.toString(), client, db: drizzle(client, { schema: s }) };
};
const drop = (name: string) =>
  admin`DROP DATABASE IF EXISTS ${admin(name)} WITH (FORCE)`;

// Migrate once. Every worker sees its own copy on the same Postgres server.
async function openDatabase() {
  const name = dbName();
  await admin`CREATE DATABASE ${admin(name)} TEMPLATE ${admin(template)}`;
  onTestFinished(() => drop(name));
  const { db, client, url } = connect(name);
  onTestFinished(() => client.end());
  // The driver only resolves repositories in the caller’s transaction. Each
  // API and worker installs its own publishers, tied to its own database.
  installCodeLoop(db);
  return { db, url };
}
let bundles = "";

export async function build(program: string) {
  process.env.DELIVERY_CREDENTIALS_KEY = CREDENTIALS_KEY;
  process.env.PLATFORM_URL = "http://127.0.0.1";
  bundles = mkdtempSync(join(tmpdir(), "one-machine-lictory-"));
  mkdirSync(join(bundles, "apps/machine"), { recursive: true });
  symlinkSync(program, join(bundles, "apps/machine/dist"));
  symlinkSync(join(root, "node_modules"), join(bundles, "node_modules"));
  for (const app of ["api", "worker"])
    execFileSync(
      "node",
      [join(root, "apps", app, "build.mjs"), join(bundles, app)],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
  await admin`CREATE DATABASE ${admin(template)}`;
  const { client, db } = connect(template);
  try {
    await migrate(db, { migrationsFolder: join(root, "drizzle") });
  } finally {
    await client.end();
  }
}
export async function clear() {
  try {
    await drop(template);
  } finally {
    await admin.end();
    if (bundles) rmSync(bundles, { recursive: true, force: true });
  }
}

async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** The cookie that somebody who signed in to this Lictory sends. */
export function signedCookie(env: Record<string, string>, token: string) {
  const { name, secret } = sessionCookie(env);
  const signature = createHmac("sha256", secret).update(token).digest("base64");
  return `${name}=${encodeURIComponent(`${token}.${signature}`)}`;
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
  // A worker processes every organization in its database. It must see only
  // the code host, clocks and API of this drill.
  const database = await openDatabase();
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
        visibility: "organization",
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
    WORKSPACE_CLIENT_DIR: join(root, "apps/api/workspace-client"),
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
  // As when the process is killed: every connection breaks at once.
  const kill = async () => {
    api.kill("SIGKILL");
    await until(() => gone(api));
  };
  onTestFinished(async () => {
    await kill();
    if (process.env.LICTORY_E2E_LOG) console.log(log);
    // A retry can hide a database deadlock even from a successful drill.
    if (log.includes('"event":"machine.error"'))
      throw new Error(
        "The machine API logged an unexpected error. Run with LICTORY_E2E_LOG=1 for details.",
      );
  });
  await start();
  const worker = run("worker");
  onTestFinished(async () => {
    worker.kill("SIGKILL");
    await until(() => gone(worker));
  });

  const own = <T extends typeof s.sessionAttempt | typeof s.agentSessionEvent>(
    table: T,
    id: string,
  ) => and(eq(table.organizationId, organizationId), eq(table.sessionId, id));
  const prompt = (steps: object[]) =>
    `Do this.\n\n\`\`\`steps\n${JSON.stringify(steps)}\n\`\`\``;
  const events = (id: string) =>
    db
      .select()
      .from(s.agentSessionEvent)
      .where(own(s.agentSessionEvent, id))
      .orderBy(asc(s.agentSessionEvent.sequence));
  const upload = async (files: Record<string, Buffer>) => {
    const ids = [];
    for (const [name, content] of Object.entries(files)) {
      const file = await uploadSessionFile(db, owner, {
        organizationId,
        name,
        content,
      });
      ids.push(file.id);
    }
    return ids;
  };
  return {
    url,
    db,
    gitDir,
    agent,
    provider,
    kill,
    start,
    async deploy(finishStream: () => void) {
      api.kill("SIGTERM");
      await until(() => log.includes("api.shutdown"));
      // While the model is streaming the process must still answer the
      // machine's heartbeats and hold its workspace tunnel.
      const draining = await fetch(url + "/readyz");
      finishStream();
      if (draining.status !== 503)
        throw new Error("The API still accepts new traffic.");
      await until(() => gone(api), 35_000);
      if (api.exitCode !== 0) throw new Error(log);
      await start();
    },
    async workspace(sessionId: string) {
      const token = crypto.randomUUID();
      await db.insert(s.session).values({
        id: crypto.randomUUID(),
        token,
        userId: owner,
        expiresAt: new Date(Date.now() + 300_000),
        updatedAt: new Date(),
      });
      const cookie = signedCookie(env, token);
      return async () => {
        const ws = new WebSocket(
          `ws://127.0.0.1:${port}/_workspace/${sessionId}/ws?orchestrationProtocol=${ORCHESTRATION_PROTOCOL}`,
          { headers: { origin: url, cookie } },
        );
        ws.on("error", () => undefined);
        await once(ws, "open");
        return ws;
      };
    },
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
        { personal: false },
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
          prompt: prompt(steps),
        },
      );
      return session.id;
    },
    // Gives the agent an item, as a person does: with another model, a few
    // words and files.
    async give(
      title: string,
      steps: object[],
      files: Record<string, Buffer>,
      model: string,
    ) {
      const [type] = await db
        .select({ id: s.workItemType.id })
        .from(s.workItemType)
        .where(eq(s.workItemType.organizationId, organizationId));
      const workItemId = crypto.randomUUID();
      await executeMutation(
        db,
        { userId: owner },
        {
          protocol: PROTOCOL,
          id: crypto.randomUUID(),
          organizationId,
          command: {
            type: "createWorkItem",
            projectId,
            workItemId,
            typeId: type!.id,
            parentId: null,
            title,
            description: "",
          },
        },
      );
      const session = await startSessionOnItem(
        db,
        { userId: owner },
        {
          organizationId,
          agentId: agent.id,
          workItemId,
          prompt: prompt(steps),
          model: {
            codingTool: "claude",
            model,
            connectionId: agent.modelConnectionId!,
          },
          files: await upload(files),
        },
      );
      return session.id;
    },
    async tell(
      sessionId: string,
      steps: object[],
      files: Record<string, Buffer>,
    ) {
      await sendSessionMessage(
        db,
        { userId: owner },
        {
          organizationId,
          sessionId,
          text: prompt(steps),
          files: await upload(files),
        },
      );
    },
    async continue(sessionId: string, steps: object[]) {
      const session = await continueSession(
        db,
        { userId: owner },
        {
          organizationId,
          sessionId,
          text: prompt(steps),
        },
      );
      return session.id;
    },
    async session(id: string) {
      const [row] = await db
        .select()
        .from(s.agentSession)
        .where(
          and(
            eq(s.agentSession.organizationId, organizationId),
            eq(s.agentSession.id, id),
          ),
        );
      return row!;
    },
    // What each machine said last: why it takes no work, if it does not.
    machines: () =>
      db
        .select({
          name: s.runner.name,
          state: s.runner.state,
          refusing: s.runner.refusing,
          lastError: s.runner.lastError,
          lastSeenAt: s.runner.lastSeenAt,
        })
        .from(s.runner)
        .where(eq(s.runner.organizationId, organizationId)),
    // With the name of the machine each of them ran on.
    attempts: (id: string) =>
      db
        .select({
          id: s.sessionAttempt.id,
          state: s.sessionAttempt.state,
          expires: s.sessionAttempt.leaseExpiresAt,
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
            eq(s.agentApproval.organizationId, organizationId),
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
