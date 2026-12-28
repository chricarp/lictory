import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import {
  PROTOCOL,
  mutationSchema,
  type Command,
} from "@lictory/core/contracts/protocol";
import { seedOrganization } from "@lictory/core/domain/organization";
import { executeMutation } from "@lictory/core/domain/service";
import { deleteAccount } from "@lictory/core/domain/account-deletion";
import type { DomainError } from "@lictory/core/domain/errors";

// Saved views (docs/internals/saved-views.md): personal to their author,
// shared with the project by its list curators, and unreachable from
// another organization or by another person while personal.

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const databaseName = `lictory_saved_views_test_${crypto.randomUUID().replaceAll("-", "")}`;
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
  if (created) await admin`DROP DATABASE ${admin(databaseName)}`;
  await admin.end();
});

async function user(name: string) {
  const id = crypto.randomUUID();
  await db.insert(s.user).values({ id, name, email: `${id}@example.test` });
  return id;
}

async function organization(members: [string, string][]) {
  const organizationId = crypto.randomUUID();
  await db.insert(s.organization).values({
    id: organizationId,
    name: "Workspace",
    slug: `org-${organizationId.slice(0, 8)}`,
    createdAt: new Date(),
  });
  for (const [userId, role] of members)
    await db.insert(s.member).values({
      id: crypto.randomUUID(),
      organizationId,
      userId,
      role,
      createdAt: new Date(),
    });
  await seedOrganization(db, organizationId);
  return organizationId;
}

const runner =
  (organizationId: string) =>
  (actor: string, command: Command, id = crypto.randomUUID()) =>
    executeMutation(
      db,
      { userId: actor },
      { protocol: PROTOCOL, id, organizationId, command },
    );

async function refused(
  promise: Promise<unknown>,
  category: DomainError["category"],
  pattern?: RegExp,
) {
  await assert.rejects(promise, (error: unknown) => {
    const e = error as DomainError;
    assert.equal(e.category, category, (e as Error).message);
    if (pattern) assert.match(e.message, pattern);
    return true;
  });
}

// An administrator who created the project (its project administrator),
// Ada in Product (changes item properties: a list curator), Bo with no
// discipline, and an outsider who owns another organization.
async function fixture() {
  const [owner, ada, bo, outsider] = await Promise.all(
    ["Owner", "Ada", "Bo", "Outsider"].map(user),
  );
  const organizationId = await organization([
    [owner!, "owner"],
    [ada!, "member"],
    [bo!, "member"],
  ]);
  const otherOrganizationId = await organization([[outsider!, "owner"]]);
  const run = runner(organizationId);
  const projectId = crypto.randomUUID();
  await run(owner!, {
    type: "createProject",
    visibility: "organization",
    projectId,
    name: "Payments",
    key: "PAY",
  });
  const [product] = await db
    .select({ id: s.discipline.id })
    .from(s.discipline)
    .where(
      and(
        eq(s.discipline.projectId, projectId),
        eq(s.discipline.name, "Product"),
      ),
    );
  await run(owner!, {
    type: "setDisciplineMember",
    projectId,
    disciplineId: product!.id,
    userId: ada!,
    member: true,
  });
  const save = async (
    actor: string,
    name: string,
    query = "status=started",
  ) => {
    const viewId = crypto.randomUUID();
    await run(actor, { type: "saveView", viewId, projectId, name, query });
    return viewId;
  };
  const row = async (viewId: string) =>
    (await db.select().from(s.savedView).where(eq(s.savedView.id, viewId)))[0];
  return {
    owner: owner!,
    ada: ada!,
    bo: bo!,
    outsider: outsider!,
    organizationId,
    otherOrganizationId,
    projectId,
    run,
    save,
    row,
  };
}

void test("a saved view is personal: only its author renames or deletes it, and nobody else can tell it exists", async () => {
  const { owner, bo, run, save, row } = await fixture();
  const viewId = await save(bo, "My bugs", "type=bug&assignee=me");
  assert.deepEqual(
    (({ ownerId, name, query, shared }) => ({ ownerId, name, query, shared }))(
      (await row(viewId))!,
    ),
    {
      ownerId: bo,
      name: "My bugs",
      query: "type=bug&assignee=me",
      shared: false,
    },
  );
  await run(bo, { type: "renameView", viewId, name: "Bugs" });
  assert.equal((await row(viewId))!.name, "Bugs");
  // Even an organization administrator gets the answer a missing view gets.
  for (const command of [
    { type: "renameView", viewId, name: "Mine now" },
    { type: "setViewShared", viewId, shared: true },
    { type: "deleteView", viewId },
  ] satisfies Command[])
    await refused(run(owner, command), "not_found", /no longer exists/);
  assert.equal((await row(viewId))!.name, "Bugs");
  await run(bo, { type: "deleteView", viewId });
  assert.equal(await row(viewId), undefined);
  await refused(run(bo, { type: "deleteView", viewId }), "not_found");
});

void test("sharing takes a list curator and is undone by unsharing; shared views are audited", async () => {
  const { owner, ada, bo, organizationId, run, save, row } = await fixture();
  // Bo changes no item properties in the project: his views stay his.
  const bos = await save(bo, "Bo's");
  await refused(
    run(bo, { type: "setViewShared", viewId: bos, shared: true }),
    "forbidden",
    /share views with the project/,
  );
  assert.equal((await row(bos))!.shared, false);

  const viewId = await save(ada, "Unassigned bugs", "assignee=unassigned");
  await run(ada, { type: "setViewShared", viewId, shared: true });
  assert.equal((await row(viewId))!.shared, true);
  // A shared view is the project's: Bo reads it but cannot change it.
  await refused(
    run(bo, { type: "renameView", viewId, name: "Bo's now" }),
    "forbidden",
  );
  await refused(run(bo, { type: "deleteView", viewId }), "forbidden");
  await refused(
    run(bo, { type: "setViewShared", viewId, shared: false }),
    "forbidden",
  );
  // Even a share that would change nothing is a curator's.
  await refused(
    run(bo, { type: "setViewShared", viewId, shared: true }),
    "forbidden",
  );
  // A project administrator curates it like its author.
  await run(owner, { type: "renameView", viewId, name: "Triage" });
  await run(owner, { type: "setViewShared", viewId, shared: false });
  const unshared = (await row(viewId))!;
  assert.deepEqual(
    [unshared.name, unshared.shared, unshared.ownerId],
    ["Triage", false, ada],
  );
  // Back to Ada's personal view: the administrator no longer reaches it.
  await refused(run(owner, { type: "deleteView", viewId }), "not_found");
  // Renaming to the same name changes and records nothing.
  await run(ada, { type: "setViewShared", viewId, shared: true });
  await run(owner, { type: "renameView", viewId, name: "Triage" });
  await run(owner, { type: "deleteView", viewId });

  const audited = await db
    .select({
      action: s.configurationAudit.action,
      detail: s.configurationAudit.detail,
    })
    .from(s.configurationAudit)
    .where(eq(s.configurationAudit.organizationId, organizationId))
    .orderBy(asc(s.configurationAudit.createdAt));
  const views = audited.filter((a) =>
    ["saveView", "renameView", "setViewShared", "deleteView"].includes(
      a.action,
    ),
  );
  assert.deepEqual(
    views.map((a) => [a.action, a.detail.previous]),
    [
      ["setViewShared", { shared: false, name: "Unassigned bugs" }],
      ["renameView", { name: "Unassigned bugs" }],
      ["setViewShared", { shared: true, name: "Triage" }],
      ["setViewShared", { shared: false, name: "Triage" }],
      [
        "deleteView",
        { name: "Triage", query: "assignee=unassigned", ownerId: ada },
      ],
    ],
  );
  // Personal views are nobody else's business: renaming Bo's view is not
  // audited.
  await run(bo, { type: "renameView", viewId: bos, name: "Bo's views" });
  assert.equal(
    (
      await db
        .select()
        .from(s.configurationAudit)
        .where(eq(s.configurationAudit.organizationId, organizationId))
    ).filter((a) => a.action === "renameView").length,
    1,
  );
});

void test("another organization's view is unreachable by id, and views cannot be saved into its projects", async () => {
  const { ada, outsider, otherOrganizationId, projectId, run, save, row } =
    await fixture();
  const viewId = await save(ada, "Ada's");
  await run(ada, { type: "setViewShared", viewId, shared: true });
  const elsewhere = runner(otherOrganizationId);
  // From the outsider's own organization, the id does not exist.
  for (const command of [
    { type: "renameView", viewId, name: "Taken" },
    { type: "setViewShared", viewId, shared: false },
    { type: "deleteView", viewId },
  ] satisfies Command[])
    await refused(elsewhere(outsider, command), "not_found");
  // Nor can a view be saved into another organization's project.
  await refused(
    elsewhere(outsider, {
      type: "saveView",
      viewId: crypto.randomUUID(),
      projectId,
      name: "Into theirs",
      query: "",
    }),
    "not_found",
  );
  // Naming the first organization is refused by membership.
  await assert.rejects(
    run(outsider, { type: "deleteView", viewId }),
    (e: DomainError) =>
      e.category === "forbidden" || e.category === "not_found",
  );
  const kept = (await row(viewId))!;
  assert.deepEqual([kept.name, kept.shared], ["Ada's", true]);
});

void test("saving is idempotent and refused in an archived project", async () => {
  const { owner, ada, organizationId, projectId, run, row } = await fixture();
  const viewId = crypto.randomUUID();
  const mutationId = crypto.randomUUID();
  const command: Command = {
    type: "saveView",
    viewId,
    projectId,
    name: "Once",
    query: "sort=priority",
  };
  await run(ada, command, mutationId);
  const replay = await run(ada, command, mutationId);
  assert.equal(replay.replayed, true);
  assert.equal(
    (
      await db
        .select()
        .from(s.savedView)
        .where(eq(s.savedView.organizationId, organizationId))
    ).length,
    1,
  );
  assert.equal((await row(viewId))!.query, "sort=priority");

  await run(owner, { type: "archiveProject", projectId, archived: true });
  await refused(
    run(ada, {
      type: "saveView",
      viewId: crypto.randomUUID(),
      projectId,
      name: "Late",
      query: "",
    }),
    "conflict",
    /archived/,
  );
  for (const command of [
    { type: "renameView", viewId, name: "Later" },
    { type: "setViewShared", viewId, shared: true },
    { type: "deleteView", viewId },
  ] satisfies Command[])
    await refused(run(ada, command), "conflict", /Restore it/);
  await run(owner, { type: "archiveProject", projectId, archived: false });
  await run(ada, { type: "deleteView", viewId });
  assert.equal(await row(viewId), undefined);
});

void test("deleting an account deletes its personal views and keeps its shared ones", async () => {
  const { ada, run, save, row } = await fixture();
  const personal = await save(ada, "Mine");
  const shared = await save(ada, "Ours");
  await run(ada, { type: "setViewShared", viewId: shared, shared: true });
  await deleteAccount(db, ada);
  assert.equal(await row(personal), undefined);
  assert.equal((await row(shared))!.shared, true);
});

void test("a shared view whose author has left is deleted, not unshared to nobody", async () => {
  const { owner, ada, organizationId, run, save, row } = await fixture();
  const viewId = await save(ada, "Ada's triage");
  await run(ada, { type: "setViewShared", viewId, shared: true });
  await db
    .delete(s.member)
    .where(
      and(
        eq(s.member.organizationId, organizationId),
        eq(s.member.userId, ada),
      ),
    );
  await refused(
    run(owner, { type: "setViewShared", viewId, shared: false }),
    "conflict",
    /Delete it instead/,
  );
  assert.equal((await row(viewId))!.shared, true);
  await run(owner, { type: "deleteView", viewId });
  assert.equal(await row(viewId), undefined);
});

void test("an agent limited to other projects reaches none of this project's views", async () => {
  const { owner, organizationId, projectId, run, save } = await fixture();
  const otherProjectId = crypto.randomUUID();
  await run(owner, {
    type: "createProject",
    visibility: "organization",
    projectId: otherProjectId,
    name: "Ledger",
    key: "LED",
  });
  const viewId = await save(owner, "Owner's");
  const agent = (command: Command) =>
    executeMutation(
      db,
      {
        userId: owner,
        surface: "mcp",
        agentScope: {
          id: crypto.randomUUID(),
          organizationId,
          name: "Scout",
          handle: "scout",
          access: "write",
          projectIds: [otherProjectId],
          sessionId: null,
        },
      },
      { protocol: PROTOCOL, id: crypto.randomUUID(), organizationId, command },
    );
  await refused(
    agent({
      type: "saveView",
      viewId: crypto.randomUUID(),
      projectId,
      name: "Agent's",
      query: "",
    }),
    "forbidden",
    /limited to other projects/,
  );
  for (const command of [
    { type: "renameView", viewId, name: "Agent's" },
    { type: "setViewShared", viewId, shared: true },
    { type: "deleteView", viewId },
  ] satisfies Command[])
    await refused(agent(command), "forbidden", /limited to other projects/);
});

void test("a view needs a name, and its query is stored without the leading “?”", () => {
  const parse = (command: Record<string, unknown>) =>
    mutationSchema.safeParse({
      protocol: PROTOCOL,
      id: crypto.randomUUID(),
      organizationId: "org",
      command: {
        type: "saveView",
        viewId: crypto.randomUUID(),
        projectId: "project",
        ...command,
      },
    }).success;
  assert.equal(parse({ name: "  ", query: "" }), false);
  assert.equal(parse({ name: "x".repeat(81), query: "" }), false);
  assert.equal(parse({ name: "Bugs", query: "?status=started" }), false);
  assert.equal(parse({ name: "Bugs", query: "x".repeat(2001) }), false);
  assert.equal(parse({ name: "Bugs", query: "status=started" }), true);
});
