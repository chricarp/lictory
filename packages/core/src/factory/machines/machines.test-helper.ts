import assert from "node:assert/strict";
import { and, asc, eq, sql } from "drizzle-orm";
import { noEffects } from "@lictory/core/capabilities/core";
import { invoke } from "@lictory/core/capabilities/registry";
import { sessionRepository } from "@lictory/core/code/ports";
import * as s from "@lictory/core/db/schema";
import { seedOrganization } from "@lictory/core/domain/organization";
import type { Database } from "@lictory/core/domain/service";
import type {
  AgentEntity,
  SessionEntity,
} from "@lictory/core/factory/entities";
import type { Machine } from "@lictory/core/factory/machines/base";
import { claim } from "@lictory/core/factory/machines/claim";
import { finished, released } from "@lictory/core/factory/machines/ending";
import {
  authenticateMachine,
  enroll,
} from "@lictory/core/factory/machines/enroll";
import { heartbeat } from "@lictory/core/factory/machines/heartbeat";
import {
  readInputs,
  started,
  takeEvents,
} from "@lictory/core/factory/machines/progress";
import { recoverLostAttempts } from "@lictory/core/factory/machines/recovery";
import {
  setSessionCompletionListener,
  setSessionWorkspaceResolver,
  type SessionCompletion,
} from "@lictory/core/factory/ports";
import {
  addConnection,
  addProject,
  addUser,
} from "@lictory/core/gateway/gateway.test-helper";
import type { Cause } from "@lictory/machine-protocol/causes";
import {
  releaseRequest,
  savedRef,
  type Assignment,
  type finishRequest,
  type MachineReport,
} from "@lictory/machine-protocol/protocol";
import type { z } from "zod";

// An organization whose sessions run on machines, and a machine as Lictory
// hears it: every step goes through the operations behind the protocol.

export const REPOSITORY = "https://code.example.test/acme/payments.git";
export const sha = (n: number) => String(n).repeat(40).slice(0, 40);

export const report = (over: Partial<MachineReport> = {}): MachineReport => ({
  protocol: 2,
  version: "1.0.0",
  engineVersion: "1.0.0",
  hostname: "build-1",
  os: "linux",
  arch: "x64",
  cpus: 8,
  memoryMb: 32_000,
  freeMemoryMb: 16_000,
  freeDiskMb: 100_000,
  slots: 4,
  isolation: "container",
  harnesses: [{ id: "claude", version: "2.1.0" }],
  ...over,
});

// The code host: Lictory can push to every repository but the ones it only
// knows by address.
export const published: SessionCompletion[] = [];
const payments: typeof sessionRepository = async (_tx, session) =>
  session.repositoryUrl?.includes("outside")
    ? null
    : { id: "payments", cloneUrl: REPOSITORY, defaultBranch: "main" };
export const installCodeHost = () => installWith(payments);
// Lictory knows the repositories that are linked (`linkRepository`).
export const installLinkedCodeHost = () => installWith(sessionRepository);
function installWith(known: typeof sessionRepository) {
  setSessionWorkspaceResolver({
    resolve: async (session) => ({
      url: session.repositoryUrl!,
      baseBranch: session.baseBranch,
      branch: session.branch!,
      auth: {
        username: "x",
        password: "one-hour",
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    }),
    address: async (_tx, session) => session.repositoryUrl,
    known,
  });
  setSessionCompletionListener({
    pushed: async (completion) => void published.push(completion),
  });
}
export function removeCodeHost() {
  setSessionWorkspaceResolver(null);
  setSessionCompletionListener(null);
}

// A repository a project administrator linked, by default the one sessions
// work in.
export async function linkRepository(
  db: Database,
  world: { organizationId: string; owner: string },
  projectIds: string[],
  url = REPOSITORY,
) {
  const { organizationId, owner } = world;
  const connectionId = crypto.randomUUID();
  const repositoryId = crypto.randomUUID();
  await db.insert(s.codeConnection).values({
    id: connectionId,
    organizationId,
    provider: "github",
    name: "Code",
    baseUrl: "https://code.example.test",
    authKind: "token",
    accountLabel: "acme",
    encryptedCredential: "x",
    encryptedWebhookSecret: "x",
    lastVerifiedAt: new Date(),
    createdById: owner,
  });
  await db.insert(s.codeRepository).values({
    id: repositoryId,
    organizationId,
    connectionId,
    externalId: repositoryId,
    fullName: new URL(url).pathname.slice(1).replace(/\.git$/, ""),
    defaultBranch: "main",
    webUrl: url.replace(/\.git$/, ""),
    cloneUrl: url,
    visibility: "private",
  });
  for (const projectId of projectIds)
    await db.insert(s.codeRepositoryProject).values({
      organizationId,
      repositoryId,
      projectId,
      linkedById: owner,
    });
  return repositoryId;
}

export const web = (db: Database, userId: string) => ({
  db,
  principal: { userId, surface: "web" as const },
  effects: noEffects,
});

export async function addMachine(
  db: Database,
  organizationId: string,
  userId: string,
  over: {
    personal?: boolean;
    name?: string;
    report?: Partial<MachineReport>;
  } = {},
): Promise<Machine> {
  const { token } = (await invoke(web(db, userId), "createRunnerRegistration", {
    organizationId,
    personal: over.personal ?? false,
  })) as { token: string };
  const { credential } = await enroll(db, {
    token,
    name: over.name ?? "node-1",
    machine: report(over.report),
  });
  const machine = await authenticateMachine(db, credential);
  assert.ok(machine);
  // Online, as after its first heartbeat.
  await beat(db, machine);
  return machine;
}

export async function addWorld(db: Database) {
  const owner = await addUser(db, "Olivia Owner");
  const ada = await addUser(db, "Ada");
  const organizationId = crypto.randomUUID();
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Northwind",
    slug: `org-${organizationId.slice(0, 8)}`,
    createdAt: new Date(),
  });
  for (const [userId, role] of [
    [owner, "owner"],
    [ada, "admin"],
  ] as const)
    await db.insert(s.member).values({
      id: crypto.randomUUID(),
      organizationId,
      userId,
      role,
      createdAt: new Date(),
    });
  await seedOrganization(db, organizationId);
  const projectId = await addProject(db, organizationId, "Payments", owner);
  const first = await addMachine(db, organizationId, owner);
  const shop = {
    owner,
    ada,
    bo: ada,
    organizationId,
    projectId,
    // A connection belongs to no machine.
    runnerId: crypto.randomUUID(),
  };
  const connectionId = await addConnection(db, shop, "http://127.0.0.1:9");
  const agent = await addAgent(db, organizationId, owner);
  return {
    owner,
    ada,
    organizationId,
    projectId,
    shop,
    connectionId,
    agent,
    first,
    second: await addMachine(db, organizationId, owner, { name: "node-2" }),
  };
}
export type World = Awaited<ReturnType<typeof addWorld>>;

export async function addAgent(
  db: Database,
  organizationId: string,
  userId: string,
  fields: Record<string, unknown> = {},
) {
  const { agent } = (await invoke(web(db, userId), "createAgent", {
    organizationId,
    kind: "runner",
    name: "Forge",
    handle: `forge_${crypto.randomUUID().slice(0, 6)}`,
    harness: "claude-code",
    model: "big",
    access: "write",
    shared: true,
    maxConcurrentSessions: 10,
    ...fields,
  })) as { agent: AgentEntity };
  return agent;
}

export async function start(
  db: Database,
  world: World,
  fields: Record<string, unknown> = {},
  userId = world.owner,
) {
  const { session } = (await invoke(web(db, userId), "startAgentSession", {
    organizationId: world.organizationId,
    agentId: world.agent.id,
    prompt: "Totals are off by a cent.",
    title: "Fix the rounding",
    repositoryUrl: REPOSITORY,
    baseBranch: "main",
    ...fields,
  })) as { session: SessionEntity };
  return session;
}

// Sessions like the one `start` makes, but for these fields.
export async function startMany(
  db: Database,
  world: World,
  n: number,
  set: Partial<typeof s.agentSession.$inferInsert>,
) {
  const { id } = await start(db, world);
  await db.update(s.agentSession).set(set).where(eq(s.agentSession.id, id));
  const seed = await sessionOf(db, id);
  const more = Array.from({ length: n - 1 }, () => {
    const id = crypto.randomUUID();
    return { ...seed, id, rootSessionId: id };
  });
  if (more.length) await db.insert(s.agentSession).values(more);
  return [id, ...more.map((row) => row.id)];
}

export async function sessionOf(db: Database, id: string) {
  const [row] = await db
    .select()
    .from(s.agentSession)
    .where(eq(s.agentSession.id, id));
  assert.ok(row);
  return row;
}
export async function attemptOf(db: Database, id: string) {
  const [row] = await db
    .select()
    .from(s.sessionAttempt)
    .where(eq(s.sessionAttempt.id, id));
  assert.ok(row);
  return row;
}
export const openRequests = (db: Database, sessionId: string) =>
  db
    .select()
    .from(s.agentApproval)
    .where(
      and(
        eq(s.agentApproval.sessionId, sessionId),
        eq(s.agentApproval.status, "pending"),
      ),
    )
    .orderBy(asc(s.agentApproval.createdAt));
// What the backoff would do by itself, now.
export const skipWait = (db: Database, id: string) =>
  db
    .update(s.agentSession)
    .set({ notBefore: null })
    .where(eq(s.agentSession.id, id));

export const beat = async (
  db: Database,
  by: Machine,
  attempts: Pick<Assignment, "attemptId" | "leaseToken">[] = [],
  over: Partial<MachineReport> = {},
) =>
  heartbeat(db, by, {
    machine: { ...by.report, ...over },
    attempts,
    lastError: null,
  });
export const holds = async (
  ...args: Parameters<typeof beat>
): Promise<boolean[]> => (await beat(...args)).attempts.map((a) => a.held);

export const silence = (db: Database, attemptId: string, seconds = 1) =>
  db
    .update(s.sessionAttempt)
    .set({
      leaseExpiresAt: sql`now() - make_interval(secs => ${seconds})`,
    })
    .where(eq(s.sessionAttempt.id, attemptId));
export async function lose(db: Database, attemptId: string) {
  await silence(db, attemptId);
  await recoverLostAttempts(db);
}

// One attempt as its machine sees it, with its own event numbers.
export async function run(db: Database, by: Machine) {
  const given = await claim(db, by);
  assert.ok(given, "The machine got no session.");
  const lease = { attemptId: given.attemptId, leaseToken: given.leaseToken };
  await started(db, by, lease, { baseSha: sha(1) });
  let seq = 0;
  const say = (type: string, data: Record<string, unknown>) =>
    takeEvents(db, by, lease, {
      events: [
        {
          seq: ++seq,
          type: type as "status",
          at: new Date().toISOString(),
          data,
        },
      ],
    });
  return {
    given,
    lease,
    say,
    idle: (failed = false) => say("status", { phase: "idle", failed }),
    ask: (kind: "permission" | "question", title: string) =>
      say("request", {
        requestId: `r${seq + 1}`,
        kind,
        title,
        action: { command: title },
        options: [],
      }),
    save: (n: number) =>
      say("checkpoint", {
        ref: savedRef(given.job.id, given.generation, n),
        sha: sha(n),
      }),
    inputs: async (after = given.inputCursor) =>
      (await readInputs(db, by, lease, after))!.inputs,
    end: (
      outcome: "completed" | "failed",
      over: Partial<z.output<typeof finishRequest>> = {},
    ) =>
      finished(db, by, lease, {
        outcome,
        error: null,
        summary: null,
        pushed: null,
        lastSeq: seq,
        usage: null,
        ...over,
      }),
    release: (
      over: {
        reason?: string;
        cause?: Cause;
        parked?: boolean;
        done?: { summary: string | null };
      } = {},
    ) =>
      released(
        db,
        by,
        lease,
        releaseRequest.parse({
          reason: "Gave up.",
          lastSeq: seq,
          ...lease,
          ...over,
        }),
      ),
  };
}
