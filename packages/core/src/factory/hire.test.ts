import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import { authenticateAccessToken } from "@lictory/core/capabilities/access-tokens";
import {
  noEffects,
  type CapabilityContext,
  type Principal,
} from "@lictory/core/capabilities/core";
import { invoke } from "@lictory/core/capabilities/registry";
import { PROTOCOL } from "@lictory/core/contracts/protocol";
import { responsibilityEvents } from "@lictory/core/contracts/responsibilities";
import { seedOrganization } from "@lictory/core/domain/organization";
import { executeMutation } from "@lictory/core/domain/service";
import { MAX_STEERING } from "@lictory/core/factory/agents";
import type {
  AgentEntity,
  ResponsibilityEntity,
} from "@lictory/core/factory/entities";
import { hireAgent } from "@lictory/core/factory/hire";
import {
  roleTemplate,
  roleTemplateProblems,
  roleTemplates,
  TEMPLATE_LIMITS,
  templateTrigger,
} from "@lictory/core/factory/roles";
import { msg, tr } from "@lictory/core/i18n/text";

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_hire_test_${crypto.randomUUID().replaceAll("-", "")}`;
const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
const url = new URL(adminUrl);
url.pathname = `/${databaseName}`;
const client = postgres(url.toString(), { max: 4, onnotice: () => undefined });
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

async function refused(call: Promise<unknown>, category: string) {
  await assert.rejects(call, (error: unknown) => {
    const e = error as { category: string; message: string };
    assert.equal(e.category, category, e.message);
    return true;
  });
}

async function fixture() {
  const organizationId = crypto.randomUUID();
  const ada = crypto.randomUUID();
  await db
    .insert(s.user)
    .values({ id: ada, name: "Ada", email: `${ada}@example.test` });
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Acme",
    slug: organizationId,
    createdAt: new Date(),
  });
  await db.insert(s.member).values({
    id: crypto.randomUUID(),
    organizationId,
    userId: ada,
    role: "owner",
    createdAt: new Date(),
  });
  await seedOrganization(db, organizationId);
  const projectId = crypto.randomUUID();
  await executeMutation(
    db,
    { userId: ada },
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
  const agentRows = (agentId: string) =>
    db
      .select()
      .from(s.agent)
      .where(
        and(
          eq(s.agent.organizationId, organizationId),
          eq(s.agent.id, agentId),
        ),
      );
  const responsibilities = (agentId: string) =>
    db
      .select()
      .from(s.agentResponsibility)
      .where(eq(s.agentResponsibility.agentId, agentId));
  const steering = (agentId: string) =>
    db
      .select()
      .from(s.agentSteeringVersion)
      .where(eq(s.agentSteeringVersion.agentId, agentId));
  const audit = (targetId: string) =>
    db
      .select()
      .from(s.auditEvent)
      .where(
        and(
          eq(s.auditEvent.organizationId, organizationId),
          eq(s.auditEvent.targetId, targetId),
        ),
      );
  return {
    organizationId,
    ada,
    projectId,
    agentRows,
    responsibilities,
    steering,
    audit,
  };
}

// The form's submission for a template, as the browser builds it: the
// template's values, with the time zone and filters the person chose.
function fromTemplate(id: string, timezone = "Europe/Rome") {
  const t = roleTemplate(id)!;
  return {
    kind: t.workplace,
    ...(t.workplace === "runner" ? { harness: "claude-code" as const } : {}),
    name: t.name,
    handle: `${t.handle}_${crypto.randomUUID().slice(0, 6)}`,
    avatar: t.avatar,
    description: tr(t.description),
    role: tr(t.title),
    access: t.access,
    instructions: t.steering,
    roleTemplate: t.id,
    responsibilities: t.responsibilities.map((r) => ({
      title: tr(r.title),
      task: r.task,
      trigger: templateTrigger(r.trigger, timezone),
    })),
  };
}

void test("every role template is valid against the responsibility catalog and the agent's limits", () => {
  assert.deepEqual(roleTemplateProblems(), []);
  assert.equal(roleTemplates.length, 7);
  assert.ok(TEMPLATE_LIMITS.steering <= MAX_STEERING);
  for (const t of roleTemplates)
    for (const r of t.responsibilities)
      if (r.trigger.kind === "event")
        assert.ok(responsibilityEvents.includes(r.trigger.event), r.key);
  // The validator catches what a broken template would bring.
  const broken = {
    ...roleTemplate("triager")!,
    id: "broken",
    handle: "Not A Handle",
    steering: "x".repeat(TEMPLATE_LIMITS.steering + 1),
    responsibilities: [
      {
        key: "listen",
        title: msg("Listen"),
        task: "Listen to everything.",
        trigger: { kind: "event" as const, event: "message.posted" as const },
      },
    ],
    needs: [],
  };
  const problems = roleTemplateProblems([broken]);
  assert.ok(problems.some((p) => p.includes("handle")));
  assert.ok(problems.some((p) => p.includes("steering")));
  assert.ok(problems.some((p) => p.includes("channel")));
});

void test("hiring from a role creates the agent, steering v1 and exactly the chosen responsibilities", async () => {
  const f = await fixture();
  const agentId = crypto.randomUUID();
  const input = fromTemplate("triager");
  // The person adjusts what the template prefilled before submitting.
  const result = (await invoke(web(f.ada), "createAgent", {
    organizationId: f.organizationId,
    agentId,
    ...input,
    name: "Sorter",
    homeProjectId: f.projectId,
    responsibilities: input.responsibilities.map((r) => ({
      ...r,
      title: "Triage payments issues",
      projectId: f.projectId,
    })),
  })) as { agent: AgentEntity; responsibilities: ResponsibilityEntity[] };
  assert.equal(result.agent.name, "Sorter");
  assert.equal(result.agent.role, "Issue triager");
  assert.equal(result.agent.steeringVersion, 1);
  assert.equal(result.responsibilities.length, 1);

  const [agent] = await f.agentRows(agentId);
  assert.equal(agent?.ownerId, f.ada);
  assert.equal(agent?.homeProjectId, f.projectId);
  const versions = await f.steering(agentId);
  assert.deepEqual(
    versions.map((v) => [v.version, v.text, v.authorId]),
    [[1, roleTemplate("triager")!.steering, f.ada]],
  );
  const given = await f.responsibilities(agentId);
  assert.equal(given.length, 1);
  assert.equal(given[0]!.title, "Triage payments issues");
  assert.equal(given[0]!.eventType, "issue.opened");
  assert.equal(given[0]!.projectId, f.projectId);
  // Set by the person who hired it.
  assert.equal(given[0]!.createdById, f.ada);
  assert.equal(given[0]!.state, "active");

  // Audited as today, with where the form started.
  const created = (await f.audit(agentId)).find(
    (e) => e.action === "agent.created",
  );
  assert.deepEqual(
    (created?.detail as { roleTemplate?: unknown }).roleTemplate,
    { roleTemplate: "triager", version: 1 },
  );
  const responsibilityAudit = await f.audit(given[0]!.id);
  assert.deepEqual(
    responsibilityAudit.map((e) => e.action),
    ["responsibility.created"],
  );

  // Unticked: an analyst hired without its morning report holds none.
  const analystId = crypto.randomUUID();
  await invoke(web(f.ada), "createAgent", {
    organizationId: f.organizationId,
    agentId: analystId,
    ...fromTemplate("analyst"),
    responsibilities: [],
  });
  assert.equal((await f.responsibilities(analystId)).length, 0);

  // A retried hire returns the agent and adds nothing twice.
  const again = (await invoke(web(f.ada), "createAgent", {
    organizationId: f.organizationId,
    agentId,
    ...input,
  })) as { agent: AgentEntity };
  assert.equal(again.agent.id, agentId);
  assert.equal((await f.responsibilities(agentId)).length, 1);
  assert.equal((await f.steering(agentId)).length, 1);
});

void test("a refused responsibility leaves nothing created", async () => {
  const f = await fixture();
  const agentId = crypto.randomUUID();
  const input = fromTemplate("analyst");
  await refused(
    invoke(web(f.ada), "createAgent", {
      organizationId: f.organizationId,
      agentId,
      ...input,
      responsibilities: [
        ...input.responsibilities,
        {
          title: "Watch a repository that is not there",
          task: "Look at new issues.",
          trigger: {
            kind: "event",
            event: "issue.opened",
            repositoryId: crypto.randomUUID(),
          },
        },
      ],
    }),
    "not_found",
  );
  assert.equal((await f.agentRows(agentId)).length, 0);
  assert.equal((await f.steering(agentId)).length, 0);
  assert.equal((await f.responsibilities(agentId)).length, 0);
  assert.equal((await f.audit(agentId)).length, 0);
  const projected = await db
    .select()
    .from(s.factoryEntity)
    .where(eq(s.factoryEntity.key, `agent:${agentId}`));
  assert.equal(projected.length, 0);

  // An external agent runs no sessions, so it cannot be hired with work.
  const externalId = crypto.randomUUID();
  await refused(
    invoke(web(f.ada), "createAgent", {
      organizationId: f.organizationId,
      agentId: externalId,
      ...input,
      kind: "external",
    }),
    "validation",
  );
  assert.equal((await f.agentRows(externalId)).length, 0);
});

void test("only people hire agents", async () => {
  const f = await fixture();
  const hired = (await invoke(web(f.ada), "createAgent", {
    organizationId: f.organizationId,
    ...fromTemplate("planner"),
  })) as { agent: AgentEntity };
  const { secret } = (await invoke(web(f.ada), "createAgentToken", {
    organizationId: f.organizationId,
    agentId: hired.agent.id,
    expiresInDays: 30,
  })) as { secret: string };
  const token = (await authenticateAccessToken(db, secret))!;
  const asAgent = context({
    userId: token.userId,
    surface: "mcp",
    tokenId: token.tokenId,
    agentName: token.name,
    agent: token.agent,
    access: token.access,
  });
  const agentId = crypto.randomUUID();
  await refused(
    invoke(asAgent, "createAgent", {
      organizationId: f.organizationId,
      agentId,
      ...fromTemplate("triager"),
    }),
    "forbidden",
  );
  // The domain refuses too, whatever surface calls it.
  await refused(
    hireAgent(
      db,
      { userId: f.ada, agent: token.agent },
      f.organizationId,
      { ...fromTemplate("triager"), kind: "hosted" },
      agentId,
    ),
    "forbidden",
  );
  assert.equal((await f.agentRows(agentId)).length, 0);

  // An unknown role is refused before anything is written.
  await refused(
    hireAgent(
      db,
      { userId: f.ada },
      f.organizationId,
      { ...fromTemplate("triager"), kind: "hosted", roleTemplate: "intern" },
      agentId,
    ),
    "validation",
  );
  assert.equal((await f.agentRows(agentId)).length, 0);
});
