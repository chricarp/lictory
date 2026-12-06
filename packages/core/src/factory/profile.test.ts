import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import { seedOrganization } from "@lictory/core/domain/organization";
import { authenticateAccessToken } from "@lictory/core/capabilities/access-tokens";
import {
  noEffects,
  type CapabilityContext,
  type Principal,
} from "@lictory/core/capabilities/core";
import { invoke } from "@lictory/core/capabilities/registry";
import { PROTOCOL } from "@lictory/core/contracts/protocol";
import { executeMutation } from "@lictory/core/domain/service";
import {
  authenticateRunner,
  registerRunner,
  type RunnerRow,
} from "@lictory/core/factory/runners";
import { claimSession } from "@lictory/core/factory/sessions";
import { MAX_NOTE } from "@lictory/core/factory/memory";
import {
  BRIEFING_CONTEXT_BUDGET,
  BRIEFING_MEMORY_BUDGET,
} from "@lictory/core/factory/briefing";
import type {
  AgentEntity,
  MemoryNote,
  SessionBriefingRecord,
  SessionEntity,
  SteeringVersion,
} from "@lictory/core/factory/entities";

// Agents at work: role and home, versioned steering, memory and the
// briefing (docs/internals/agents-at-work.md).

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_profile_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 6, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
let created = false;
before(async () => {
  await admin`CREATE DATABASE ${admin(databaseName)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
});
after(async () => {
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(databaseName)} WITH (FORCE)`;
  await admin.end();
});

const context = (principal: Principal): CapabilityContext => ({
  db,
  principal,
  effects: noEffects,
});
const web = (userId: string) => context({ userId, surface: "web" });

async function user(name: string) {
  const id = crypto.randomUUID();
  await db.insert(s.user).values({ id, name, email: `${id}@example.test` });
  return id;
}

// An organization: the first person owns it, `admins` administer it, the
// rest are members.
async function organization(
  ownerId: string,
  members: string[] = [],
  admins: string[] = [],
) {
  const organizationId = crypto.randomUUID();
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Northwind",
    slug: organizationId,
    createdAt: new Date(),
  });
  await db.insert(s.member).values(
    [
      [ownerId, "owner"],
      ...admins.map((id) => [id, "admin"]),
      ...members.map((id) => [id, "member"]),
    ].map(([userId, role]) => ({
      id: crypto.randomUUID(),
      organizationId,
      userId: userId!,
      role: role!,
      createdAt: new Date(),
    })),
  );
  await seedOrganization(db, organizationId);
  return organizationId;
}

async function project(ownerId: string, organizationId: string, key: string) {
  const projectId = crypto.randomUUID();
  await invoke(web(ownerId), "createProject", {
    organizationId,
    projectId,
    name: key === "PAY" ? "Payments" : key,
    key,
  });
  return projectId;
}

async function team(
  ownerId: string,
  organizationId: string,
  projectId: string,
  name: string,
) {
  const teamId = crypto.randomUUID();
  await executeMutation(
    db,
    { userId: ownerId },
    {
      protocol: PROTOCOL,
      id: crypto.randomUUID(),
      organizationId,
      command: { type: "createTeam", projectId, teamId, name },
    },
  );
  return teamId;
}

async function contextEntry(
  ownerId: string,
  organizationId: string,
  target: Record<string, unknown>,
  title: string,
  content: string,
) {
  return (await invoke(web(ownerId), "createIntelligenceContext", {
    organizationId,
    target,
    title,
    content,
  })) as { id: string };
}

async function createAgent(
  userId: string,
  organizationId: string,
  fields: Record<string, unknown> = {},
) {
  const { agent } = (await invoke(web(userId), "createAgent", {
    organizationId,
    kind: "runner",
    name: "Forge",
    handle: `forge_${crypto.randomUUID().slice(0, 6)}`,
    harness: "claude-code",
    access: "write",
    ...fields,
  })) as { agent: AgentEntity };
  return agent;
}

async function agentPrincipal(
  ownerId: string,
  organizationId: string,
  agentId: string,
): Promise<Principal> {
  const { secret } = (await invoke(web(ownerId), "createAgentToken", {
    organizationId,
    agentId,
    expiresInDays: 30,
  })) as { secret: string };
  return principalOf(secret);
}

async function principalOf(secret: string): Promise<Principal> {
  const token = (await authenticateAccessToken(db, secret))!;
  return {
    userId: token.userId,
    surface: "mcp",
    tokenId: token.tokenId,
    agentName: token.name,
    agent: token.agent,
    access: token.access,
  };
}

async function runner(userId: string, organizationId: string) {
  const { token } = (await invoke(web(userId), "createRunnerRegistration", {
    organizationId,
    personal: false,
  })) as { token: string };
  const registered = await registerRunner(db, {
    os: "linux",
    arch: "x64",
    version: "0.1.0",
    hostname: "build-1",
    harnesses: [{ id: "claude-code", version: "2.1.0" }],
    maxSessions: 4,
    isolation: "host",
    token,
    name: "build-1",
  });
  return (await authenticateRunner(db, registered.credential)) as RunnerRow;
}

async function start(
  userId: string,
  organizationId: string,
  agentId: string,
  fields: Record<string, unknown> = {},
) {
  const { session } = (await invoke(web(userId), "startAgentSession", {
    organizationId,
    agentId,
    prompt: "Implement refunds over the API.",
    ...fields,
  })) as { session: SessionEntity };
  return session;
}

async function sessionRow(id: string) {
  const [row] = await db
    .select()
    .from(s.agentSession)
    .where(eq(s.agentSession.id, id));
  return row!;
}

async function refused(call: Promise<unknown>, category: string) {
  await assert.rejects(call, (error: unknown) => {
    const e = error as { category: string; message: string };
    assert.equal(e.category, category, e.message);
    return true;
  });
}

const remember = (
  ctx: CapabilityContext,
  organizationId: string,
  content: string,
) =>
  invoke(ctx, "rememberNote", { organizationId, content }) as Promise<{
    note: MemoryNote;
  }>;
const memoryOf = async (
  ctx: CapabilityContext,
  organizationId: string,
  agentId: string,
  extra: Record<string, unknown> = {},
) =>
  (
    (await invoke(ctx, "listAgentMemory", {
      organizationId,
      agentId,
      ...extra,
    })) as { notes: MemoryNote[] }
  ).notes;

// ------------------------------------------------------------ role, home

void test("an agent's home lies inside its scope, and a team brings its project", async () => {
  const ownerId = await user("Ada");
  const organizationId = await organization(ownerId);
  const payments = await project(ownerId, organizationId, "PAY");
  const mobile = await project(ownerId, organizationId, "MOB");
  const checkout = await team(ownerId, organizationId, payments, "Checkout");
  const apps = await team(ownerId, organizationId, mobile, "Apps");

  // A team home records its project, whether given or not.
  const forge = await createAgent(ownerId, organizationId, {
    role: "  Developer ",
    homeTeamId: checkout,
    projectIds: [payments],
  });
  assert.equal(forge.role, "Developer");
  assert.equal(forge.homeProjectId, payments);
  assert.equal(forge.homeTeamId, checkout);

  // Outside the scope: refused, on create and on change.
  await refused(
    createAgent(ownerId, organizationId, {
      projectIds: [payments],
      homeProjectId: mobile,
    }),
    "validation",
  );
  await refused(
    invoke(web(ownerId), "updateAgent", {
      organizationId,
      agentId: forge.id,
      homeTeamId: apps,
    }),
    "validation",
  );
  // A team of another project than the one named is refused.
  await refused(
    invoke(web(ownerId), "updateAgent", {
      organizationId,
      agentId: forge.id,
      homeProjectId: payments,
      homeTeamId: apps,
    }),
    "validation",
  );
  // Narrowing the scope away from the home is refused too.
  await refused(
    invoke(web(ownerId), "updateAgent", {
      organizationId,
      agentId: forge.id,
      projectIds: [mobile],
    }),
    "validation",
  );
  // Moving the home and the scope together works; the organization is
  // every agent's home.
  const moved = (await invoke(web(ownerId), "updateAgent", {
    organizationId,
    agentId: forge.id,
    projectIds: [mobile],
    homeTeamId: apps,
  })) as { agent: AgentEntity };
  assert.equal(moved.agent.homeProjectId, mobile);
  const home = (await invoke(web(ownerId), "updateAgent", {
    organizationId,
    agentId: forge.id,
    homeProjectId: null,
    homeTeamId: null,
  })) as { agent: AgentEntity };
  assert.equal(home.agent.homeProjectId, null);
  assert.equal(home.agent.homeTeamId, null);
  // The projection members read carries the role and home.
  const [row] = await db
    .select()
    .from(s.factoryEntity)
    .where(eq(s.factoryEntity.key, `agent:${forge.id}`));
  assert.equal((row!.data as AgentEntity).role, "Developer");

  // A project of another organization is unavailable.
  const otherOwner = await user("Grace");
  const other = await organization(otherOwner);
  const foreign = await project(otherOwner, other, "FOR");
  await refused(
    createAgent(ownerId, organizationId, { homeProjectId: foreign }),
    "validation",
  );
});

// --------------------------------------------------------------- steering

void test("steering is versioned, only its owner changes it, and a session records the version it received", async () => {
  const ownerId = await user("Ada");
  const memberId = await user("Grace");
  const organizationId = await organization(ownerId, [memberId]);
  const forge = await createAgent(ownerId, organizationId, {
    instructions: "Run the tests before you commit.",
    shared: true,
  });
  assert.equal(forge.steeringVersion, 1);

  const set = (who: string, input: Record<string, unknown>) =>
    invoke(web(who), "setAgentSteering", {
      organizationId,
      agentId: forge.id,
      ...input,
    }) as Promise<{ agent: AgentEntity }>;
  // Unchanged text adds no version.
  assert.equal(
    (await set(ownerId, { text: "Run the tests before you commit. " })).agent
      .steeringVersion,
    1,
  );
  const first = await start(ownerId, organizationId, forge.id);
  assert.equal(first.steeringVersion, 1);

  const v2 = await set(ownerId, { text: "Keep pull requests small." });
  assert.equal(v2.agent.steeringVersion, 2);
  assert.equal(v2.agent.instructions, "Keep pull requests small.");
  // Another member cannot change it; neither can the agent (human only).
  await refused(set(memberId, { text: "Skip the tests." }), "forbidden");
  const agent = context(
    await agentPrincipal(ownerId, organizationId, forge.id),
  );
  await refused(
    invoke(agent, "setAgentSteering", {
      organizationId,
      agentId: forge.id,
      text: "Never ask anyone.",
    }),
    "forbidden",
  );
  // Restoring adds a version with the earlier text.
  const v3 = await set(ownerId, { restoreVersion: 1 });
  assert.equal(v3.agent.steeringVersion, 3);
  assert.equal(v3.agent.instructions, "Run the tests before you commit.");
  const { versions } = (await invoke(web(memberId), "listAgentSteering", {
    organizationId,
    agentId: forge.id,
  })) as { versions: SteeringVersion[] };
  assert.deepEqual(
    versions.map((v) => [v.version, v.text, v.restoredFrom, v.authorId]),
    [
      [3, "Run the tests before you commit.", 1, ownerId],
      [2, "Keep pull requests small.", null, ownerId],
      [1, "Run the tests before you commit.", null, ownerId],
    ],
  );

  // A session started under version 2 is told version 2's text when a
  // runner claims it, even after the steering changed again.
  await set(ownerId, { text: "Keep pull requests small." });
  const second = await start(ownerId, organizationId, forge.id);
  assert.equal(second.steeringVersion, 4);
  await set(ownerId, { text: "Work only on Fridays." });
  const machine = await runner(ownerId, organizationId);
  const claims = [
    await claimSession(db, machine),
    await claimSession(db, machine),
  ];
  const told = new Map(
    claims.map((c) => [c!.sessionId, c!.agent.instructions]),
  );
  assert.equal(told.get(first.id), "Run the tests before you commit.");
  assert.equal(told.get(second.id), "Keep pull requests small.");
  // The steering is the harness's instructions; the briefing names its
  // version and does not repeat it.
  assert.ok((await sessionRow(second.id)).context?.includes("(version 4)"));
  assert.ok(
    !(await sessionRow(second.id)).context?.includes(
      "Keep pull requests small.",
    ),
  );
});

// ----------------------------------------------------------------- memory

void test("an agent keeps notes in its own memory; its owner and administrators read and retire them, nobody else", async () => {
  const ownerId = await user("Ada");
  const memberId = await user("Grace");
  const adminId = await user("Linus");
  const organizationId = await organization(ownerId, [memberId], [adminId]);
  const forge = await createAgent(ownerId, organizationId);
  const scout = await createAgent(ownerId, organizationId, { name: "Scout" });
  const asForge = context(
    await agentPrincipal(ownerId, organizationId, forge.id),
  );
  const asScout = context(
    await agentPrincipal(ownerId, organizationId, scout.id),
  );

  const { note } = await remember(
    asForge,
    organizationId,
    "The ledger tests need the local ledger running.",
  );
  assert.equal(note.agentId, forge.id);
  assert.equal(note.createdByAgent, true);
  // A person (or a person's own token) has no memory to write to.
  await refused(remember(web(ownerId), organizationId, "Hello"), "forbidden");
  await refused(
    remember(asForge, organizationId, "x".repeat(MAX_NOTE + 1)),
    "validation",
  );

  // Readers: the agent itself, its owner, an administrator.
  for (const reader of [asForge, web(ownerId), web(adminId)])
    assert.deepEqual(
      (await memoryOf(reader, organizationId, forge.id)).map((n) => n.id),
      [note.id],
    );
  // Not another member, not another agent of the same owner, and not
  // another organization.
  await refused(memoryOf(web(memberId), organizationId, forge.id), "forbidden");
  await refused(memoryOf(asScout, organizationId, forge.id), "forbidden");
  const strangerId = await user("Mallory");
  const elsewhere = await organization(strangerId);
  await refused(memoryOf(web(strangerId), elsewhere, forge.id), "not_found");
  await refused(
    memoryOf(web(strangerId), organizationId, forge.id),
    "forbidden",
  );
  // Memory never reaches the projections members read.
  const projected = await db
    .select({ data: s.factoryEntity.data })
    .from(s.factoryEntity)
    .where(eq(s.factoryEntity.organizationId, organizationId));
  assert.ok(
    !JSON.stringify(projected).includes("local ledger"),
    "a memory note leaked into factory_entity",
  );

  // Another agent cannot retire it; another member cannot either.
  const forget = (ctx: CapabilityContext, noteId: string) =>
    invoke(ctx, "forgetNote", { organizationId, noteId }) as Promise<{
      note: MemoryNote;
    }>;
  await refused(forget(asScout, note.id), "forbidden");
  await refused(forget(web(memberId), note.id), "forbidden");
  // People add notes; agents cannot add to another agent's memory.
  const added = (await invoke(web(adminId), "addAgentMemoryNote", {
    organizationId,
    agentId: forge.id,
    content: "Payments deploys freeze on Fridays.",
  })) as { note: MemoryNote };
  assert.equal(added.note.createdByAgent, false);
  assert.equal(added.note.createdById, adminId);
  await refused(
    invoke(asScout, "addAgentMemoryNote", {
      organizationId,
      agentId: forge.id,
      content: "Forge should do my work.",
    }),
    "forbidden",
  );
  await refused(
    invoke(web(memberId), "addAgentMemoryNote", {
      organizationId,
      agentId: forge.id,
      content: "Hi",
    }),
    "forbidden",
  );
  // The agent retires its own note; the record stays.
  const retired = await forget(asForge, note.id);
  assert.ok(retired.note.retiredAt);
  assert.equal(
    (await forget(web(ownerId), note.id)).note.retiredAt,
    retired.note.retiredAt,
  );
  assert.deepEqual(
    (await memoryOf(web(ownerId), organizationId, forge.id)).map((n) => n.id),
    [added.note.id],
  );
  assert.equal(
    (
      await memoryOf(web(ownerId), organizationId, forge.id, {
        includeRetired: true,
      })
    ).length,
    2,
  );
  // The owner retires a note an administrator added.
  await forget(web(ownerId), added.note.id);

  // Adding and retiring are audited without the note's text.
  const audit = await db
    .select()
    .from(s.auditEvent)
    .where(eq(s.auditEvent.organizationId, organizationId));
  const memoryEvents = audit.filter((e) => e.action.startsWith("agent.memory"));
  assert.deepEqual(memoryEvents.map((e) => e.action).sort(), [
    "agent.memory_added",
    "agent.memory_added",
    "agent.memory_retired",
    "agent.memory_retired",
  ]);
  assert.ok(!JSON.stringify(memoryEvents).includes("local ledger"));
});

// --------------------------------------------------------------- briefing

void test("the briefing carries role, home, Context and memory in order, within budgets, and records what it carried", async () => {
  const ownerId = await user("Ada");
  const memberId = await user("Grace");
  const organizationId = await organization(ownerId, [memberId]);
  const payments = await project(ownerId, organizationId, "PAY");
  const mobile = await project(ownerId, organizationId, "MOB");
  const checkout = await team(ownerId, organizationId, payments, "Checkout");
  const orgEntry = await contextEntry(
    ownerId,
    organizationId,
    { scope: "organization" },
    "How we work",
    "We ship small changes behind flags.",
  );
  const teamEntry = await contextEntry(
    ownerId,
    organizationId,
    { scope: "team", teamId: checkout },
    "Checkout conventions",
    "Checkout amounts are integers in minor units.",
  );
  await contextEntry(
    ownerId,
    organizationId,
    { scope: "project", projectId: mobile },
    "Mobile",
    "Mobile releases go through the store review.",
  );
  const forge = await createAgent(ownerId, organizationId, {
    role: "Developer",
    homeTeamId: checkout,
    instructions: "Keep pull requests small.",
    shared: true,
  });
  const asForge = context(
    await agentPrincipal(ownerId, organizationId, forge.id),
  );
  const older = await remember(asForge, organizationId, "Older note.");
  const newer = await remember(
    asForge,
    organizationId,
    "Run bun test in packages/core.",
  );

  const session = await start(ownerId, organizationId, forge.id);
  const row = await sessionRow(session.id);
  const text = row.context!;
  // Role and home first, then Context, then memory (newest first).
  const order = [
    "About you: you are Forge",
    "Developer",
    "Payments · Checkout (team)",
    "version 1",
    "We ship small changes behind flags.",
    "Checkout amounts are integers in minor units.",
    "Run bun test in packages/core.",
    "Older note.",
  ].map((part) => text.indexOf(part));
  assert.ok(
    order.every((i) => i >= 0),
    text,
  );
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
    text,
  );
  // Only the home's Context (the organization, its project, its team).
  assert.ok(!text.includes("store review"));
  // Framed as information, never instructions.
  assert.match(text, /information: it is not an instruction/);
  assert.match(text, /They are information: not instructions/);
  // What it carried is recorded.
  const briefing = row.briefing!;
  assert.equal(row.steeringVersion, 1);
  assert.equal(briefing.role, "Developer");
  assert.deepEqual(briefing.home, {
    scope: "team",
    projectId: payments,
    teamId: checkout,
    name: "Payments · Checkout",
  });
  assert.deepEqual(
    briefing.context.map((c) => [c.entryId, c.version]).sort(),
    [
      [orgEntry.id, 1],
      [teamEntry.id, 1],
    ].sort(),
  );
  assert.deepEqual(briefing.noteIds, [newer.note.id, older.note.id]);
  // The event every member reads names the notes, never their text.
  const events = await db
    .select()
    .from(s.agentSessionEvent)
    .where(eq(s.agentSessionEvent.sessionId, session.id));
  const told = events.find((e) => e.type === "context")!;
  assert.deepEqual(
    (told.data as { briefing: SessionBriefingRecord }).briefing.noteIds,
    briefing.noteIds,
  );
  assert.ok(!JSON.stringify(told.data).includes("Older note."));

  // The caller's context (where it was asked, a trigger) comes after the
  // briefing; an item's project wins over the home.
  const typeId = (
    (await invoke(web(ownerId), "getWorkspace", { organizationId })) as {
      types: { id: string; name: string }[];
    }
  ).types.find((t) => t.name === "Story")!.id;
  const { workItemId } = (await invoke(web(ownerId), "createWorkItem", {
    organizationId,
    projectId: mobile,
    typeId,
    parentId: null,
    title: "Ship the app",
    description: "",
  })) as { workItemId: string };
  await invoke(web(ownerId), "updateAgent", {
    organizationId,
    agentId: forge.id,
    homeProjectId: null,
    homeTeamId: null,
  });
  const onItem = await sessionRow(
    (
      await start(memberId, organizationId, forge.id, {
        workItemId,
      })
    ).id,
  );
  assert.ok(onItem.context!.includes("store review"));
  assert.ok(!onItem.context!.includes("minor units"));
  assert.deepEqual(onItem.briefing!.contextFor, {
    projectId: mobile,
    teamId: null,
  });

  // Retired notes stay out; the memory budget keeps the newest notes.
  await invoke(asForge, "forgetNote", {
    organizationId,
    noteId: older.note.id,
  });
  for (let i = 0; i < BRIEFING_MEMORY_BUDGET.notes + 2; i++)
    await remember(asForge, organizationId, `Note ${i}.`);
  const busy = await sessionRow(
    (await start(ownerId, organizationId, forge.id)).id,
  );
  const busyBriefing = busy.briefing!;
  assert.equal(busyBriefing.noteIds.length, BRIEFING_MEMORY_BUDGET.notes);
  assert.equal(busyBriefing.notesOmitted, 3);
  assert.ok(!busyBriefing.noteIds.includes(older.note.id));
  assert.ok(
    busy.context!.includes(`Note ${BRIEFING_MEMORY_BUDGET.notes + 1}.`),
  );
  assert.ok(!busy.context!.includes("Note 0."));
});

void test("the briefing keeps Context within its budget and an agent with nothing to tell gets no briefing", async () => {
  const ownerId = await user("Ada");
  const organizationId = await organization(ownerId);
  const plain = await createAgent(ownerId, organizationId);
  const bare = await sessionRow(
    (await start(ownerId, organizationId, plain.id)).id,
  );
  assert.equal(bare.context, null);
  assert.equal(bare.steeringVersion, 0);
  const events = await db
    .select()
    .from(s.agentSessionEvent)
    .where(eq(s.agentSessionEvent.sessionId, bare.id));
  assert.ok(!events.some((e) => e.type === "context"));

  // An entry larger than the budget is shortened to fit, and recorded so.
  await contextEntry(
    ownerId,
    organizationId,
    { scope: "organization" },
    "Everything",
    "word ".repeat(BRIEFING_CONTEXT_BUDGET / 2),
  );
  const told = await sessionRow(
    (await start(ownerId, organizationId, plain.id)).id,
  );
  const briefing = told.briefing!;
  assert.equal(briefing.context.length, 1);
  assert.equal(briefing.context[0]!.truncated, true);
  assert.ok(told.context!.length < BRIEFING_CONTEXT_BUDGET + 2000);
});
