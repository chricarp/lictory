import { report } from "@lictory/core/factory/machines/machines.test-helper";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import {
  noEffects,
  type CapabilityError,
} from "@lictory/core/capabilities/core";
import { validateInvitationPlacement } from "@lictory/core/domain/invitation-placement";
import { authenticateAccessToken } from "@lictory/core/capabilities/access-tokens";
import {
  capabilities,
  capabilitiesFor,
  invoke,
} from "@lictory/core/capabilities/registry";
import { postMessage } from "@lictory/core/channels/writer";
import { PROTOCOL, type Command } from "@lictory/core/contracts/protocol";
import { seedOrganization } from "@lictory/core/domain/organization";
import { directory, executeMutation } from "@lictory/core/domain/service";
import type { AgentEntity } from "@lictory/core/factory/entities";
import { processResponsibilities } from "@lictory/core/factory/responsibilities";
import { enroll } from "@lictory/core/factory/machines/enroll";
import { startSession } from "@lictory/core/factory/sessions";
import { taskTitle } from "@lictory/core/factory/tasks";
import { handleMcpHttp } from "@lictory/core/mcp/server";
import {
  processNotificationEvents,
  queueNotifications,
} from "@lictory/core/notifications/events";
import { createNotificationService } from "@lictory/core/notifications/service";

// The parts of Lictory an organization uses (docs/internals/parts.md): what
// each configuration refuses, who may change it, and the task that is one
// work item with its agent session.

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const name = `lictory_parts_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${name}`;
const client = postgres(url.toString(), { max: 5, onnotice: () => undefined });
const db = drizzle(client, { schema: s });
let created = false;
before(async () => {
  await admin`CREATE DATABASE ${admin(name)}`;
  created = true;
  await migrate(db, { migrationsFolder: "drizzle" });
});
after(async () => {
  await client.end();
  if (created) await admin`DROP DATABASE ${admin(name)} WITH (FORCE)`;
  await admin.end();
});

async function fixture({ project = true } = {}) {
  const organizationId = crypto.randomUUID();
  const [ada, bo] = [crypto.randomUUID(), crypto.randomUUID()];
  await db.insert(s.user).values(
    [ada, bo].map((id, i) => ({
      id,
      name: i ? "Bo" : "Ada",
      email: `${id}@example.test`,
    })),
  );
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Parts",
    slug: organizationId,
    createdAt: new Date(),
  });
  await db.insert(s.member).values(
    [ada, bo].map((userId, i) => ({
      id: crypto.randomUUID(),
      organizationId,
      userId,
      role: i ? "member" : "owner",
      createdAt: new Date(),
    })),
  );
  await seedOrganization(db, organizationId);
  const call = <T>(userId: string, capability: string, input: object = {}) =>
    invoke(
      { db, principal: { userId, surface: "web" }, effects: noEffects },
      capability,
      { organizationId, ...input },
    ) as Promise<T>;
  const run = (userId: string, command: Command) =>
    executeMutation(
      db,
      { userId },
      { protocol: PROTOCOL, id: crypto.randomUUID(), organizationId, command },
    );
  const projectId = crypto.randomUUID();
  if (project)
    await run(ada, {
      type: "createProject",
      visibility: "organization",
      projectId,
      name: "Payments",
      key: "PAY",
    });
  const agent = async () =>
    (
      await call<{ agent: AgentEntity }>(ada, "createAgent", {
        kind: "runner",
        name: "Forge",
        handle: `forge_${organizationId.slice(0, 6)}`,
        harness: "claude-code",
        access: "write",
        shared: true,
      })
    ).agent;
  return { organizationId, projectId, ada, bo, call, run, agent };
}

const partOff = (error: CapabilityError) =>
  error.category === "forbidden" && error.details.kind === "part_off";
const domainPartOff = (error: { category: string; kind?: string }) =>
  error.category === "forbidden" && error.kind === "part_off";

// Only these operations make sense in either part. Everything else must
// name its part in the registry, including new workspace commands.
void test("every capability declares a part or is explicitly shared", () => {
  const shared = `
    listOrganizations getWorkspace listWorkItems getWorkItem listLabels searchMembers
    syncDirectory getAdministratorHealth createProject updateProject archiveProject
    setProjectMember setProjectVisibility setTerminalAccess createWorkItem updateWorkItem rankWorkItem addRelation removeRelation
    reorderWorkItem createLabel updateLabel archiveWorkItem updateSpecification
    setProjectType createStatus updateStatus archiveStatus
    listNotifications countUnreadNotifications getNotificationPreferences getWatching
    markNotificationsRead archiveNotifications setNotificationPreferences resetNotificationPreferences
    watchWorkItem listAttachments startAttachmentUpload finishAttachmentUpload removeAttachment
    getAttachmentDownloadUrl setOrganizationLogo removeOrganizationLogo setOrganizationBrandColor
    listAccessTokens createAccessToken revokeAccessToken getOrganizationSecurity
    setTwoFactorRequirement resetMemberTwoFactor setOrganizationParts listAuditLog
    requestOrganizationExport listOrganizationExports scheduleOrganizationDeletion
    cancelOrganizationDeletion searchKnowledge listEventTypes listEvents waitForEvents
    getAgentEventPolicy setAgentEventPolicy listEventSubscriptions createEventWebhook
    updateEventWebhook setEventSubscriptionState deleteEventSubscription testEventWebhook
    listHumanOnlyOperations
    listModelConnections connectModel updateModelConnection removeModelConnection
    checkModelConnection chooseWorkModel getSpend listBudgets setBudget removeBudget
  `
    .trim()
    .split(/\s+/);
  assert.deepEqual(
    capabilities
      .filter((c) => !c.part)
      .map((c) => c.name)
      .sort(),
    shared.sort(),
  );
});

void test("an organization uses both parts until an administrator chooses", async () => {
  const f = await fixture();
  const roster = await directory(db, f.ada, f.organizationId);
  assert.deepEqual(roster.parts, { work: true, factory: true });
  await f.call(f.ada, "listAgents");
  await f.call(f.ada, "listChannels");
  await assert.rejects(
    f.call(f.bo, "setOrganizationParts", { work: true, factory: false }),
    (e: CapabilityError) => e.category === "forbidden",
  );
  await assert.rejects(
    f.call(f.ada, "setOrganizationParts", { work: false, factory: false }),
    (e: CapabilityError) => e.category === "validation",
  );
});

void test("without the Factory its operations are refused and its data stays", async () => {
  const f = await fixture();
  const agent = await f.agent();
  await f.call(f.ada, "setOrganizationParts", { work: true, factory: false });
  await assert.rejects(f.call(f.ada, "listAgents"), partOff);
  await assert.rejects(
    f.call(f.ada, "startTask", { agentId: agent.id, prompt: "Fix it" }),
    partOff,
  );
  await f.call(f.ada, "listChannels");
  await f.call(f.ada, "setOrganizationParts", { work: true, factory: true });
  const { agents } = await f.call<{ agents: AgentEntity[] }>(
    f.ada,
    "listAgents",
  );
  assert.ok(agents.some((a) => a.id === agent.id));
  const events = await db
    .select({ detail: s.auditEvent.detail })
    .from(s.auditEvent)
    .where(
      and(
        eq(s.auditEvent.organizationId, f.organizationId),
        eq(s.auditEvent.action, "organization.parts_changed"),
      ),
    );
  assert.equal(events.length, 2);
});

void test("without Work & Spaces every member shapes plain work, and specifications are refused", async () => {
  const f = await fixture();
  await f.call(f.ada, "setOrganizationParts", { work: false, factory: true });
  for (const name of [
    "listIntelligenceContext",
    "listConnectors",
    "listMilestones",
    "listChannels",
  ])
    await assert.rejects(
      f.call(
        f.ada,
        name,
        name === "listMilestones" ? { projectId: f.projectId } : {},
      ),
      partOff,
      name,
    );
  await assert.rejects(f.call(f.ada, "listSpaces"), partOff);
  const roster = await directory(db, f.bo, f.organizationId);
  await assert.rejects(
    validateInvitationPlacement(db, f.ada, f.organizationId, {
      projectId: f.projectId,
      disciplineIds: [roster.disciplines[0]!.id],
    }),
    domainPartOff,
  );
  const agent = await f.agent();
  await assert.rejects(
    f.call(f.ada, "createResponsibility", {
      agentId: agent.id,
      title: "Review",
      task: "Review the specification.",
      trigger: { kind: "event", event: "specification.approved" },
    }),
    partOff,
  );
  const visible = await f.call<{ types: { hasSpecification: boolean }[] }>(
    f.ada,
    "getWorkspace",
    {},
  );
  assert.ok(visible.types.length > 0);
  assert.ok(visible.types.every((t) => !t.hasSpecification));
  const item = (hasSpecification: boolean): Command => ({
    type: "createWorkItem",
    projectId: f.projectId,
    workItemId: crypto.randomUUID(),
    typeId: roster.types.find((t) => t.hasSpecification === hasSpecification)!
      .id,
    parentId: null,
    title: "Retry refunds",
  });
  // Bo holds no discipline.
  await f.run(f.bo, item(false));
  await assert.rejects(f.run(f.bo, item(true)), domainPartOff);
  await assert.rejects(
    f.run(f.ada, {
      type: "createChannel",
      channelId: crypto.randomUUID(),
      kind: "public",
      name: "builds",
    }),
    domainPartOff,
  );
});

void test("a task is one work item in progress with its session, once per mutation", async () => {
  const f = await fixture();
  const agent = await f.agent();
  await f.call(f.ada, "setOrganizationParts", { work: false, factory: true });
  const input = {
    agentId: agent.id,
    prompt: "Retry failed refunds once. Add a test for the retry.",
    mutationId: crypto.randomUUID(),
  };
  type Task = { workItemId: string; key: string; session: { id: string } };
  const task = await f.call<Task>(f.bo, "startTask", input);
  assert.deepEqual(await f.call<Task>(f.bo, "startTask", input), task);
  assert.equal(task.key, "PAY-1");
  const [item] = await db
    .select({
      title: s.workItem.title,
      assigneeId: s.workItem.assigneeId,
      category: s.workflowStatus.category,
    })
    .from(s.workItem)
    .innerJoin(s.workflowStatus, eq(s.workflowStatus.id, s.workItem.statusId))
    .where(eq(s.workItem.organizationId, f.organizationId));
  assert.deepEqual(item, {
    title: "Retry failed refunds once",
    assigneeId: f.bo,
    category: "started",
  });
  const sessions = await db
    .select({
      key: s.factoryEntity.key,
      workItemId: s.factoryEntity.workItemId,
    })
    .from(s.factoryEntity)
    .where(
      and(
        eq(s.factoryEntity.organizationId, f.organizationId),
        eq(s.factoryEntity.type, "session"),
      ),
    );
  assert.deepEqual(sessions, [
    { key: `session:${task.session.id}`, workItemId: task.workItemId },
  ]);
  // Work in progress keeps the Factory on.
  await assert.rejects(
    f.call(f.ada, "setOrganizationParts", { work: true, factory: false }),
    (e: CapabilityError) => e.details.kind === "factory_in_progress",
  );
});

void test("a refused session leaves no work item behind", async () => {
  const f = await fixture();
  await f.call(f.ada, "setOrganizationParts", { work: false, factory: true });
  await assert.rejects(
    f.call(f.ada, "startTask", {
      agentId: crypto.randomUUID(),
      prompt: "Fix it",
    }),
    (e: CapabilityError) => e.category === "not_found",
  );
  const items = await db
    .select({ id: s.workItem.id })
    .from(s.workItem)
    .where(eq(s.workItem.organizationId, f.organizationId));
  assert.equal(items.length, 0);
});

const revisionOf = async (workItemId: string) => {
  const [row] = await db
    .select({ id: s.specificationRevision.id })
    .from(s.specificationRevision)
    .where(eq(s.specificationRevision.workItemId, workItemId));
  return row!.id;
};

void test("the writers behind the operations refuse an off part themselves", async () => {
  const f = await fixture();
  const agent = await f.agent();
  const { token } = await f.call<{ token: string }>(
    f.ada,
    "createRunnerRegistration",
    { personal: false },
  );
  const channelId = crypto.randomUUID();
  await f.run(f.ada, {
    type: "createChannel",
    channelId,
    kind: "public",
    name: "builds",
  });
  const start = () =>
    startSession(
      db,
      { userId: f.ada },
      {
        organizationId: f.organizationId,
        agentId: agent.id,
        prompt: "Fix it",
        channelId,
      },
    );
  await f.call(f.ada, "setOrganizationParts", { work: true, factory: false });
  await assert.rejects(start(), domainPartOff);
  await assert.rejects(
    enroll(db, { machine: report(), token, name: "build-1" }),
    domainPartOff,
  );

  await f.call(f.ada, "setOrganizationParts", { work: false, factory: true });
  await assert.rejects(
    db.transaction((tx) =>
      postMessage(
        tx,
        { userId: f.ada },
        { organizationId: f.organizationId, channelId, body: "Hello" },
      ),
    ),
    domainPartOff,
  );
  // The token outlived the pause, and work starts without its channel.
  await enroll(db, { machine: report(), token, name: "build-1" });
  const { id } = await start();
  const [session] = await db
    .select({ channelId: s.agentSession.channelId })
    .from(s.agentSession)
    .where(eq(s.agentSession.id, id));
  assert.equal(session!.channelId, null);
});

void test("nobody is told about an off part, and what was there waits for it", async () => {
  const f = await fixture();
  const inbox = createNotificationService(db);
  const notify = async () => {
    await db.transaction((tx) =>
      queueNotifications(
        tx,
        f.organizationId,
        (["review_decided", "agent_session_finished", "assigned"] as const).map(
          (kind) => ({ userIds: [f.bo], kind, actorId: f.ada }),
        ),
      ),
    );
    await processNotificationEvents(db);
  };
  const seen = async () => {
    const { items, unread } = await inbox.list(f.bo, {
      limit: 50,
      status: "all",
    });
    assert.equal(unread[f.organizationId] ?? 0, items.length);
    return items.map((n) => n.kind).sort();
  };
  await notify();
  assert.equal((await seen()).length, 3);
  await f.call(f.ada, "setOrganizationParts", { work: false, factory: true });
  assert.deepEqual(await seen(), ["agent_session_finished", "assigned"]);
  await f.call(f.ada, "setOrganizationParts", { work: true, factory: false });
  assert.deepEqual(await seen(), ["assigned", "review_decided"]);
  await notify();
  await f.call(f.ada, "setOrganizationParts", { work: true, factory: true });
  // The second round had no agent session to tell about.
  assert.deepEqual(await seen(), [
    "agent_session_finished",
    "assigned",
    "assigned",
    "review_decided",
    "review_decided",
  ]);
});

void test("responsibilities rest while the Factory is off and resume with it", async () => {
  const f = await fixture();
  const agent = await f.agent();
  const { responsibility } = await f.call<{ responsibility: { id: string } }>(
    f.ada,
    "createResponsibility",
    {
      agentId: agent.id,
      title: "Tidy up",
      task: "Remove dead code.",
      trigger: {
        kind: "schedule",
        cadence: "daily",
        at: "09:00",
        timezone: "UTC",
      },
    },
  );
  await db
    .update(s.agentResponsibility)
    .set({ nextRunAt: new Date(Date.now() - 60_000) })
    .where(eq(s.agentResponsibility.id, responsibility.id));
  const firings = () =>
    db
      .select({ status: s.agentResponsibilityFiring.status })
      .from(s.agentResponsibilityFiring)
      .where(
        eq(s.agentResponsibilityFiring.responsibilityId, responsibility.id),
      );
  await f.call(f.ada, "setOrganizationParts", { work: true, factory: false });
  await processResponsibilities(db);
  assert.deepEqual(await firings(), []);
  await f.call(f.ada, "setOrganizationParts", { work: true, factory: true });
  await enroll(db, {
    machine: report(),
    name: "build-1",
    token: (
      await f.call<{ token: string }>(f.ada, "createRunnerRegistration", {
        personal: false,
      })
    ).token,
  });
  await processResponsibilities(db);
  assert.deepEqual(await firings(), [{ status: "started" }]);
});

void test("an agent is offered and told about the parts its organization uses; a person's token keeps everything", async () => {
  const f = await fixture();
  const { agent } = await f.call<{ agent: AgentEntity }>(f.ada, "createAgent", {
    kind: "external",
    name: "Scout",
    handle: "scout",
    access: "write",
  });
  const { secret } = await f.call<{ secret: string }>(
    f.ada,
    "createAgentToken",
    { agentId: agent.id, name: "Scout", expiresInDays: null },
  );
  const connect = async () => {
    const token = (await authenticateAccessToken(db, secret))!;
    const ctx = {
      db,
      principal: { ...token, surface: "mcp" as const },
      effects: noEffects,
    };
    const ask = async (method: string, params: object = {}) =>
      (
        (await handleMcpHttp(
          ctx,
          { jsonrpc: "2.0", id: 1, method, params },
          { headers: new Headers() },
        )) as {
          body: {
            result: { tools: { name: string }[]; instructions: string };
          };
        }
      ).body.result;
    return {
      tools: (await ask("tools/list")).tools.map((t) => t.name),
      instructions: (await ask("initialize", { protocolVersion: "2025-06-18" }))
        .instructions,
    };
  };
  const both = await connect();
  for (const name of ["askQuestion", "createThread", "claimItem", "getPage"])
    assert.ok(both.tools.includes(name), name);

  await f.call(f.ada, "setOrganizationParts", { work: false, factory: true });
  const factory = await connect();
  for (const name of ["askPerson", "claimItem", "createWorkItem"])
    assert.ok(factory.tools.includes(name), name);
  for (const name of ["askQuestion", "createThread", "getPage", "listChannels"])
    assert.ok(!factory.tools.includes(name), name);
  assert.match(both.instructions, /askQuestion/);
  assert.match(factory.instructions, /askPerson/);
  assert.doesNotMatch(
    factory.instructions,
    /askQuestion|specification|channel|Spaces/i,
  );

  const person = capabilitiesFor({ userId: f.ada, surface: "mcp" });
  assert.ok(person.some((c) => c.name === "listChannels"));
  await assert.rejects(
    invoke(
      { db, principal: { userId: f.ada, surface: "mcp" }, effects: noEffects },
      "listChannels",
      { organizationId: f.organizationId },
    ),
    partOff,
  );
});

void test("specifications written before Work & Spaces was turned off hold nothing back", async () => {
  const f = await fixture();
  const roster = await directory(db, f.ada, f.organizationId);
  const workItemId = crypto.randomUUID();
  await f.run(f.ada, {
    type: "updateProject",
    projectId: f.projectId,
    readinessPolicy: "block",
  });
  await f.run(f.ada, {
    type: "createWorkItem",
    projectId: f.projectId,
    workItemId,
    typeId: roster.types.find((t) => t.hasSpecification)!.id,
    parentId: null,
    title: "Refunds",
  });
  const started = roster.statuses.find((x) => x.category === "started")!.id;
  const move = () =>
    f.run(f.bo, { type: "updateWorkItem", workItemId, statusId: started });
  await assert.rejects(
    f.run(f.ada, { type: "updateWorkItem", workItemId, statusId: started }),
    /not ready/,
  );
  await f.call(f.ada, "setOrganizationParts", { work: false, factory: true });
  await move();
  await assert.rejects(
    f.run(f.ada, {
      type: "updateProject",
      projectId: f.projectId,
      estimateScale: "fibonacci",
    }),
    domainPartOff,
  );
  await assert.rejects(
    f.run(f.ada, { type: "updateWorkItem", workItemId, estimate: 3 }),
    domainPartOff,
  );
  await assert.rejects(
    f.run(f.ada, {
      type: "setProjectType",
      projectId: f.projectId,
      typeId: roster.types.find((t) => t.hasSpecification)!.id,
      enabled: true,
    }),
    domainPartOff,
  );
  await assert.rejects(
    f.run(f.ada, {
      type: "updateSpecification",
      workItemId,
      baseRevisionId: await revisionOf(workItemId),
      title: "Refunds",
      content: "New text",
      summary: "Edit",
    }),
    domainPartOff,
  );
});

void test("a new organization can choose the Factory before its first project, and its setup needs nothing of Work & Spaces", async () => {
  const f = await fixture({ project: false });
  await f.call(f.ada, "setOrganizationParts", { work: false, factory: true });
  await f.run(f.ada, {
    type: "createProject",
    visibility: "organization",
    projectId: f.projectId,
    name: "Payments",
    key: "PAY",
    setup: {
      readinessPolicy: "off",
      estimateScale: "none",
      iterationMode: "off",
      iterationWeeks: 2,
      iterationStartDay: 1,
      invitations: 0,
    },
  });
  const agent = await f.agent();
  // A member with no role in the project gives the first task.
  const task = await f.call<{ key: string; workItemId: string }>(
    f.bo,
    "startTask",
    { agentId: agent.id, prompt: "Add a health check" },
  );
  assert.equal(task.key, "PAY-1");
  const roster = await directory(db, f.bo, f.organizationId);
  const [item] = await db
    .select()
    .from(s.workItem)
    .where(eq(s.workItem.id, task.workItemId));
  const type = roster.types.find((t) => t.id === item!.typeId)!;
  assert.deepEqual([type.name, type.hasSpecification], ["Task", false]);
  assert.ok(
    roster.projectTypes.some(
      (t) => t.projectId === f.projectId && t.typeId === type.id,
    ),
  );
  const status = roster.statuses.find((x) => x.id === item!.statusId)!;
  assert.equal(status.category, "started");
});

void test("a task's title is the first sentence of what was asked", () => {
  assert.equal(taskTitle("Fix v1.2 login. Then test it."), "Fix v1.2 login");
  assert.equal(taskTitle("  Retry refunds\nmore detail"), "Retry refunds");
  // Shift+Enter in the task field.
  assert.equal(taskTitle("Round refunds\\\nto cents."), "Round refunds");
  assert.equal(
    taskTitle("Fix [PAY-2](item:a1) as in [Refunds](page:b2), keep user\\_id"),
    "Fix PAY-2 as in Refunds, keep user_id",
  );
  assert.ok(taskTitle("word ".repeat(60)).length <= 120);
});
