import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import { PROTOCOL, type Directory } from "@lictory/core/contracts/protocol";
import { executeMutation, directory } from "@lictory/core/domain/service";
import { seedOrganization } from "@lictory/core/domain/organization";
import { hiddenProject } from "@lictory/core/domain/hidden-project.test-helper";
import {
  applyInvitationPlacement,
  invitationIntent,
  placementOutcomeFor,
  recordFailedPlacement,
  storeInvitationPlacement,
  validateInvitationPlacement,
} from "@lictory/core/domain/invitation-placement";

const adminUrl =
  process.env.SCHEMA_TEST_DATABASE_URL ??
  "postgresql://lictory:lictory@localhost:5432/postgres";
const name = `lictory_invite_test_${crypto.randomUUID().replaceAll("-", "")}`;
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

void test("invitation placement applies on acceptance through audited, projected commands and rejects foreign projects", async () => {
  const inviterId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const otherAdminId = crypto.randomUUID();
  await db.insert(s.user).values(
    [inviterId, userId, otherAdminId].map((id) => ({
      id,
      name: id,
      email: `${id}@example.test`,
    })),
  );
  const organizationId = crypto.randomUUID();
  const foreignOrg = crypto.randomUUID();
  await db.insert(s.organization).values(
    [organizationId, foreignOrg].map((id) => ({
      id,
      name: id,
      slug: id,
      createdAt: new Date(),
    })),
  );
  await db.insert(s.member).values({
    id: crypto.randomUUID(),
    organizationId,
    userId: inviterId,
    role: "admin",
    createdAt: new Date(),
  });
  await db.insert(s.member).values({
    id: crypto.randomUUID(),
    organizationId,
    userId: otherAdminId,
    role: "admin",
    createdAt: new Date(),
  });
  await seedOrganization(db, organizationId);
  const projectId = crypto.randomUUID();
  await executeMutation(
    db,
    { userId: inviterId },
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
  const foreignProject = crypto.randomUUID();
  await db.insert(s.project).values({
    visibility: "organization",
    id: foreignProject,
    organizationId: foreignOrg,
    name: "Foreign",
    slug: "foreign",
    key: "FOR",
    createdById: inviterId,
  });
  await assert.rejects(
    validateInvitationPlacement(db, inviterId, organizationId, {
      projectId: foreignProject,
      disciplineIds: [],
    }),
    /Choose a project/,
  );
  const roster = await directory(db, inviterId, organizationId);
  const engineering = roster.disciplines.find(
    (d) => d.projectId === projectId && d.name === "Engineering",
  )!;
  const qa = roster.disciplines.find(
    (d) => d.projectId === projectId && d.name === "QA",
  )!;
  const invitationId = crypto.randomUUID();
  await db.insert(s.invitation).values({
    id: invitationId,
    organizationId,
    inviterId,
    email: `${userId}@example.test`,
    role: "member",
    status: "pending",
    expiresAt: new Date(Date.now() + 60_000),
  });
  await invitationIntent.run(
    {
      organizationId,
      inviterId,
      placement: { projectId, disciplineIds: [engineering.id, qa.id] },
    },
    () => storeInvitationPlacement(db, invitationId),
  );
  await assert.rejects(
    validateInvitationPlacement(db, inviterId, organizationId, {
      projectId: foreignProject,
      disciplineIds: [engineering.id],
    }),
  );
  // Better Auth owns these acceptance writes; its afterAcceptInvitation hook
  // calls the domain handler below after membership has been committed.
  await db.insert(s.member).values({
    id: crypto.randomUUID(),
    organizationId,
    userId,
    role: "member",
    createdAt: new Date(),
  });
  await db
    .update(s.invitation)
    .set({ status: "accepted" })
    .where(eq(s.invitation.id, invitationId));
  await db
    .delete(s.discipline)
    .where(
      and(
        eq(s.discipline.id, qa.id),
        eq(s.discipline.organizationId, organizationId),
      ),
    );
  await applyInvitationPlacement(db, invitationId, organizationId, userId);
  // The removed discipline is reported, not silently dropped; only the
  // person who accepted can read it.
  const email = `${userId}@example.test`;
  assert.deepEqual(await placementOutcomeFor(db, invitationId, email), {
    status: "partial",
    missing: ["A removed discipline"],
    reason: "Archived since the invitation was sent.",
  });
  assert.equal(
    await placementOutcomeFor(db, invitationId, "someone@example.test"),
    null,
  );
  // A failed attempt finishing after a successful one never overwrites it.
  await recordFailedPlacement(db, invitationId, organizationId, "late failure");
  assert.equal(
    (await placementOutcomeFor(db, invitationId, email))?.status,
    "partial",
  );
  let accepted = await directory(db, userId, organizationId);
  assert.ok(
    accepted.projectMembers.some(
      (m) => m.projectId === projectId && m.userId === userId,
    ),
  );
  assert.ok(
    accepted.disciplines.some(
      (d) => d.id === engineering.id && d.userIds.includes(userId),
    ),
  );
  const audit = await db
    .select()
    .from(s.configurationAudit)
    .where(
      and(
        eq(s.configurationAudit.organizationId, organizationId),
        eq(s.configurationAudit.actorId, inviterId),
      ),
    );
  assert.ok(audit.some((a) => a.action === "setDisciplineMember"));
  const projections = await db
    .select()
    .from(s.syncEntity)
    .where(eq(s.syncEntity.organizationId, organizationId));
  const projected = projections.find((p) => p.type === "directory")!
    .data as Directory;
  assert.ok(
    projected.projectMembers.some(
      (m) => m.projectId === projectId && m.userId === userId,
    ),
  );
  assert.ok(
    projected.disciplines.some(
      (d) => d.id === engineering.id && d.userIds.includes(userId),
    ),
  );
  // A repeated hook must not resurrect membership removed after acceptance.
  await executeMutation(
    db,
    { userId: inviterId },
    {
      protocol: PROTOCOL,
      id: crypto.randomUUID(),
      organizationId,
      command: { type: "setProjectMember", projectId, userId, role: null },
    },
  );
  await applyInvitationPlacement(db, invitationId, organizationId, userId);
  accepted = await directory(db, userId, organizationId);
  assert.ok(
    !accepted.projectMembers.some(
      (m) => m.projectId === projectId && m.userId === userId,
    ),
  );
  // The inviter losing invitation authority skips placement without affecting
  // the accepted organization membership.
  const secondInvitationId = crypto.randomUUID();
  await db.insert(s.invitation).values({
    id: secondInvitationId,
    organizationId,
    inviterId,
    email: `${userId}@example.test`,
    role: "member",
    status: "pending",
    expiresAt: new Date(Date.now() + 60_000),
  });
  await invitationIntent.run(
    {
      organizationId,
      inviterId,
      placement: { projectId, disciplineIds: [engineering.id] },
    },
    () => storeInvitationPlacement(db, secondInvitationId),
  );
  // Another administrator may resend someone else's invitation with a new
  // placement; it is recorded as theirs.
  await invitationIntent.run(
    {
      organizationId,
      inviterId: otherAdminId,
      placement: { projectId, disciplineIds: [] },
    },
    () => storeInvitationPlacement(db, secondInvitationId),
  );
  const [resent] = await db
    .select()
    .from(s.invitationPlacement)
    .where(eq(s.invitationPlacement.invitationId, secondInvitationId));
  assert.equal(resent!.placedById, otherAdminId);
  await invitationIntent.run(
    {
      organizationId,
      inviterId,
      placement: { projectId, disciplineIds: [engineering.id] },
    },
    () => storeInvitationPlacement(db, secondInvitationId),
  );
  await db
    .update(s.invitation)
    .set({ status: "accepted" })
    .where(eq(s.invitation.id, secondInvitationId));
  await db
    .update(s.member)
    .set({ role: "member" })
    .where(
      and(
        eq(s.member.organizationId, organizationId),
        eq(s.member.userId, inviterId),
      ),
    );
  await applyInvitationPlacement(
    db,
    secondInvitationId,
    organizationId,
    userId,
  );
  assert.equal(
    (await placementOutcomeFor(db, secondInvitationId, email))?.status,
    "skipped",
  );
  accepted = await directory(db, userId, organizationId);
  assert.ok(accepted.members.some((m) => m.id === userId));
  assert.ok(
    !accepted.projectMembers.some(
      (m) => m.projectId === projectId && m.userId === userId,
    ),
  );
});

void test("an administrator outside a members-only project neither places anyone in it nor undoes a placement", async () => {
  const f = await hiddenProject(db);
  const { organizationId } = f;
  const invitationId = crypto.randomUUID();
  await db.insert(s.invitation).values({
    id: invitationId,
    organizationId,
    inviterId: f.ada,
    email: "new@example.test",
    role: "member",
    status: "pending",
    expiresAt: new Date(Date.now() + 60_000),
  });
  const refusal = (projectId: string) =>
    validateInvitationPlacement(db, f.olga, organizationId, {
      projectId,
      disciplineIds: [],
    }).then(
      () => assert.fail("Olga placed someone in a project she cannot see"),
      (error: Error) => error.message,
    );
  assert.equal(await refusal(f.projectId), await refusal(crypto.randomUUID()));
  const send = (inviterId: string, projectId?: string) =>
    invitationIntent.run(
      {
        organizationId,
        inviterId,
        ...(projectId ? { placement: { projectId, disciplineIds: [] } } : {}),
      },
      () => storeInvitationPlacement(db, invitationId),
    );
  const placed = async () =>
    (
      await db
        .select({ projectId: s.invitationPlacement.projectId })
        .from(s.invitationPlacement)
        .where(eq(s.invitationPlacement.invitationId, invitationId))
    ).map((row) => row.projectId);
  // Ada places the person; Olga, who sees no placement, sends it again.
  await send(f.ada, f.projectId);
  await send(f.olga);
  assert.deepEqual(await placed(), [f.projectId]);
  await send(f.ada);
  assert.deepEqual(await placed(), []);
  // One she can see, she can undo.
  await send(f.ada, f.open.projectId);
  await send(f.olga);
  assert.deepEqual(await placed(), []);
});
