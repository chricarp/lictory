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
import { invoke } from "@lictory/core/capabilities/registry";
import { PROTOCOL, type Command } from "@lictory/core/contracts/protocol";
import { seedOrganization } from "@lictory/core/domain/organization";
import { directory, executeMutation } from "@lictory/core/domain/service";
import type { AgentEntity } from "@lictory/core/factory/entities";
import { taskTitle } from "@lictory/core/factory/tasks";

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

async function fixture() {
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
  await run(ada, {
    type: "createProject",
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
  await assert.rejects(f.call(f.ada, "listChannels"), partOff);
  await assert.rejects(f.call(f.ada, "listSpaces"), partOff);
  const roster = await directory(db, f.bo, f.organizationId);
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

void test("a task's title is the first sentence of what was asked", () => {
  assert.equal(taskTitle("Fix v1.2 login. Then test it."), "Fix v1.2 login");
  assert.equal(taskTitle("  Retry refunds\nmore detail"), "Retry refunds");
  assert.ok(taskTitle("word ".repeat(60)).length <= 120);
});
