import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { CapabilityError } from "@lictory/core/capabilities/core";
import { PROTOCOL, type Command } from "@lictory/core/contracts/protocol";
import { DomainError } from "@lictory/core/domain/errors";
import {
  hiddenProject,
  traces,
  type HiddenProject,
} from "@lictory/core/domain/hidden-project.test-helper";
import { leaveMembersOnlyProjects } from "@lictory/core/domain/project-access";
import { executeMutation, type Database } from "@lictory/core/domain/service";
import { openDatabase } from "@lictory/core/gateway/gateway.test-helper";

// Who a project exists for, who decides it, and what else follows from it
// (docs/internals/project-access.md). That nothing of it reaches anyone else
// is `hidden-project.test.ts`.

const database = await openDatabase(process.env.SCHEMA_TEST_DATABASE_URL);
const { db } = database;
let f: HiddenProject;
before(async () => {
  f = await hiddenProject(db);
});
after(() => database.close());

// Runs on the shared organization and leaves it as it was.
class Undo extends Error {}
async function undone(run: (tx: Database) => Promise<void>) {
  await db
    .transaction(async (tx) => {
      await run(tx);
      throw new Undo();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Undo)) throw error;
    });
}
const refusal = async (call: Promise<unknown>) => {
  try {
    await call;
  } catch (error) {
    assert.ok(
      error instanceof CapabilityError || error instanceof DomainError,
      String(error),
    );
    return { category: error.category, message: error.message };
  }
  throw new Error("It was not refused.");
};
const command = (on: Database, userId: string, c: Command) =>
  executeMutation(
    on,
    { userId },
    {
      protocol: PROTOCOL,
      id: crypto.randomUUID(),
      organizationId: f.organizationId,
      command: c,
    },
  );
const project = async (on: Database, id = f.projectId) =>
  (await on.select().from(s.project).where(eq(s.project.id, id)))[0]!;
const visibility = (on: Database, userId: string, to: string, id?: string) =>
  f.web(userId, on)("setProjectVisibility", {
    projectId: id ?? f.projectId,
    visibility: to,
  });

void test("a new project is members only, and one that exists stays open", async () => {
  await undone(async (tx) => {
    const projectId = crypto.randomUUID();
    await f.web(f.ada, tx)("createProject", {
      projectId,
      name: "Ledger",
      key: "LED",
    });
    assert.equal((await project(tx, projectId)).visibility, "members");
    // A row written before the setting, or by an older release.
    const [old] = await tx.execute<{ visibility: string }>(
      `insert into project (id, organization_id, name, slug, key, created_by_id)
       values ('old', '${f.organizationId}', 'Old', 'old', 'OLD', '${f.ada}')
       returning visibility`,
    );
    assert.equal(old!.visibility, "organization");
  });
});

void test("the project's administrators decide who sees it, nobody else", async () => {
  await undone(async (tx) => {
    assert.equal(
      (await refusal(visibility(tx, f.olga, "organization"))).category,
      "not_found",
    );
    assert.equal(
      (await refusal(visibility(tx, f.cleo, "organization"))).category,
      "forbidden",
    );
    await visibility(tx, f.ada, "organization");
    const workspace = await f.web(f.ben, tx)("getWorkspace");
    assert.ok(traces(f, workspace).includes("projectId"));
  });
});

void test("whoever closes a project stays in it", async () => {
  await undone(async (tx) => {
    // Olga opens it as an administrator of the organization, without being
    // in it.
    await visibility(tx, f.ada, "organization");
    await visibility(tx, f.olga, "members");
    const [own] = await tx
      .select()
      .from(s.projectMember)
      .where(
        and(
          eq(s.projectMember.projectId, f.projectId),
          eq(s.projectMember.userId, f.olga),
        ),
      );
    assert.equal(own?.role, "admin");
  });
});

void test("the last administrator names another before stepping down", async () => {
  await undone(async (tx) => {
    const set = (userId: string, role: string | null) =>
      f.web(f.ada, tx)("setProjectMember", {
        projectId: f.projectId,
        userId,
        role,
      });
    for (const role of ["member", null])
      assert.match(
        (await refusal(set(f.ada, role))).message,
        /last administrator/,
      );
    await set(f.cleo, "admin");
    await set(f.ada, null);
    assert.deepEqual(
      traces(f, await f.web(f.ada, tx)("getWorkspace")),
      [],
      "Ada has left it",
    );
  });
});

void test("the owners take over a project whose last administrator left the organization", async () => {
  await undone(async (tx) => {
    await tx
      .delete(s.member)
      .where(
        and(
          eq(s.member.organizationId, f.organizationId),
          eq(s.member.userId, f.ada),
        ),
      );
    const adopted = await tx.transaction((inner) =>
      leaveMembersOnlyProjects(inner, f.organizationId, f.ada),
    );
    assert.deepEqual(adopted, [f.projectId]);
    const members = await tx
      .select({ userId: s.projectMember.userId, role: s.projectMember.role })
      .from(s.projectMember)
      .where(eq(s.projectMember.projectId, f.projectId));
    assert.deepEqual(
      members.sort((a, b) => a.role.localeCompare(b.role)),
      [
        { userId: f.olga, role: "admin" },
        { userId: f.cleo, role: "member" },
      ],
    );
    const { entries } = await f.web(f.olga, tx)<{
      entries: { action: string }[];
    }>("listAuditLog", { projectId: f.projectId });
    assert.ok(
      entries.some((e) => e.action === "project.administrators_replaced"),
    );
  });
});

void test("a key a hidden project uses is refused like a reserved one", async () => {
  await undone(async (tx) => {
    const create = (userId: string, key: string) =>
      refusal(
        f.web(userId, tx)("createProject", {
          projectId: crypto.randomUUID(),
          name: "Another",
          key,
        }),
      );
    const taken = await create(f.olga, "HELIO");
    const reserved = await create(f.olga, "CHANNELS");
    assert.deepEqual(
      { ...taken, message: taken.message.replaceAll("HELIO", "KEY") },
      { ...reserved, message: reserved.message.replaceAll("CHANNELS", "KEY") },
    );
    assert.match((await create(f.ada, "HELIO")).message, /already used/);
  });
});

void test("a work item's key answers an outsider as one nobody gave", async () => {
  const [item] = await db
    .select()
    .from(s.workItem)
    .where(eq(s.workItem.id, f.ids.workItemId!));
  const key = `HELIO-${item!.number}`;
  for (const surface of ["web", "mcp"] as const)
    for (const userId of [f.olga, f.ben]) {
      const ask = (each: string) =>
        refusal(
          f.as({ userId, surface, access: "write" })("getWorkItem", {
            key: each,
          }),
        );
      const hidden = await ask(key);
      const unknown = await ask("NOPE-1");
      assert.deepEqual(
        { ...hidden, message: hidden.message.replaceAll(key, "KEY") },
        { ...unknown, message: unknown.message.replaceAll("NOPE-1", "KEY") },
      );
    }
  assert.ok(await f.web(f.cleo)("getWorkItem", { key }));
});

void test("its administrators read its audit entries, and its members do not", async () => {
  const read = (userId: string) =>
    f.web(userId)<{ entries: unknown[] }>("listAuditLog", {
      projectId: f.projectId,
    });
  const { entries } = await read(f.ada);
  assert.ok(entries.length > 0);
  assert.equal((await refusal(read(f.cleo))).category, "forbidden");
  assert.equal((await refusal(read(f.olga))).category, "not_found");
  // An administrator of the project alone, who administers nothing else.
  await undone(async (tx) => {
    await f.web(f.ada, tx)("setProjectMember", {
      projectId: f.projectId,
      userId: f.cleo,
      role: "admin",
    });
    const own = await f.web(f.cleo, tx)<{
      entries: { projectId?: string }[];
    }>("listAuditLog", { projectId: f.projectId });
    assert.ok(own.entries.length > 0);
    assert.equal(
      (await refusal(f.web(f.cleo, tx)("listAuditLog"))).category,
      "forbidden",
    );
  });
});

void test("what an agent did for it is told to its readers alone", async () => {
  const [token] = await db
    .insert(s.accessToken)
    .values(
      [f.ids.agentId!, f.open.agentId].map((agentId, i) => ({
        userId: f.ada,
        name: i ? "Forge" : "Heliotrope bot",
        scope: "write",
        prefix: "lct",
        tokenHash: crypto.randomUUID(),
        agentId,
      })),
    )
    .returning();
  const forge = (
    await db
      .select()
      .from(s.accessToken)
      .where(eq(s.accessToken.agentId, f.open.agentId))
  ).at(-1)!;
  const calls = (
    agentId: string,
    name: string,
    tokenId: string,
    projectIds: string[] | null,
  ) =>
    f.as({
      userId: f.ada,
      surface: "mcp",
      access: "write",
      tokenId,
      agent: {
        id: agentId,
        organizationId: f.organizationId,
        name,
        handle: name.toLowerCase(),
        access: "write",
        projectIds,
        sessionId: null,
      },
    });
  const bot = calls(f.ids.agentId!, "Heliotrope bot", token!.id, [f.projectId]);
  // By its key, of no item, and refused with the agent's name.
  await bot("getWorkItem", { key: "HELIO-1" });
  await bot("listLabels", { projectId: f.projectId });
  await refusal(bot("getOrganizationInsights"));
  // An agent everyone knows, that named its key.
  await calls(
    f.open.agentId,
    "Forge",
    forge.id,
    null,
  )("getWorkItem", {
    key: "HELIO-1",
  });
  const read = (userId: string) =>
    f.web(userId)("listAuditLog", { category: "agent", limit: 100 });
  assert.deepEqual(traces(f, await read(f.olga)), []);
  assert.match(JSON.stringify(await read(f.ada)), /Heliotrope bot/);
  const rows = await db
    .select()
    .from(s.capabilityInvocation)
    .where(eq(s.capabilityInvocation.organizationId, f.organizationId));
  assert.ok(rows.length >= 4);
  assert.deepEqual(
    rows.filter((row) => row.tokenId && row.projectId !== f.projectId),
    [],
  );
});

void test("its spaces and channels stay in it", async () => {
  await undone(async (tx) => {
    for (const home of [null, { projectId: f.open.projectId }]) {
      assert.match(
        (
          await refusal(
            command(tx, f.ada, {
              type: "updateChannel",
              channelId: f.ids.channelId!,
              home,
            }),
          )
        ).message,
        /belongs to a members-only project and stays there/,
      );
      assert.match(
        (
          await refusal(
            f.web(f.ada, tx)("updateSpace", {
              spaceId: f.ids.spaceId,
              home: home ?? {},
            }),
          )
        ).message,
        /belongs to a members-only project and stays there/,
      );
    }
  });
});

void test("work it blocks elsewhere is not held by what nobody there can see", async () => {
  await undone(async (tx) => {
    type Listed = {
      items: { workItemId: string; reasons: unknown[] }[];
    };
    const reasons = async () => {
      const { items } = await f.web(f.ada, tx)<Listed>("listClaimableItems", {
        projectId: f.open.projectId,
        all: true,
      });
      const item = items.find((i) => i.workItemId === f.open.itemId);
      assert.ok(item);
      return JSON.stringify(item.reasons);
    };
    assert.doesNotMatch(await reasons(), /blocked_by/);
    await visibility(tx, f.ada, "organization");
    assert.match(await reasons(), /blocked_by/);
  });
});

void test("what it cost stays in the totals, under no project", async () => {
  type Spend = {
    rows: { key: string | null; label: string | null; costUsd: number }[];
    total: { costUsd: number };
  };
  const spend = (userId: string) =>
    f.web(userId)<Spend>("getSpend", { group: "project" });
  const outside = await spend(f.olga);
  assert.equal(outside.total.costUsd, 1);
  assert.deepEqual(
    outside.rows.map(({ key, label, costUsd }) => ({ key, label, costUsd })),
    [{ key: null, label: null, costUsd: 1 }],
  );
  const inside = await spend(f.ada);
  assert.equal(inside.total.costUsd, 1);
  assert.deepEqual(
    inside.rows.map((r) => r.key),
    [f.projectId],
  );
});

void test("a crew holds only agents its lead's readers know", async () => {
  await undone(async (tx) => {
    await tx
      .update(s.agent)
      .set({ kind: "runner", harness: "claude-code" })
      .where(eq(s.agent.id, f.ids.agentId!));
    const set = f.web(f.ada, tx)("updateAgent", {
      agentId: f.open.agentId,
      crew: [f.ids.agentId],
    });
    assert.match(
      (await refusal(set)).message,
      /works only in members-only projects/,
    );
  });
});

void test("turning the Factory off is held back by the sessions one reads", async () => {
  const off = (userId: string, on: Database) =>
    f.web(userId, on)("setOrganizationParts", { work: true, factory: false });
  const status = async (on: Database) =>
    (
      await on
        .select({ status: s.agentSession.status })
        .from(s.agentSession)
        .where(eq(s.agentSession.id, f.ids.sessionId!))
    )[0]!.status;
  await undone(async (tx) => {
    await tx
      .update(s.agentSession)
      .set({ status: "completed" })
      .where(eq(s.agentSession.projectId, f.open.projectId));
    // Ada reads the hidden session, so it is hers to stop first.
    assert.equal((await refusal(off(f.ada, tx))).category, "conflict");
    // Olga is told nothing: it goes back to the queue with its work.
    await off(f.olga, tx);
    assert.equal(await status(tx), "queued");
  });
});

void test("an agent works there only when its owner is in it", async () => {
  await undone(async (tx) => {
    const agentId = crypto.randomUUID();
    await f.web(f.ben, tx)("createAgent", {
      agentId,
      kind: "runner",
      harness: "claude-code",
      name: "Outsider",
      handle: "outsider",
      access: "write",
      shared: true,
    });
    assert.match(
      (
        await refusal(
          f.web(f.ada, tx)("startAgentSession", {
            agentId,
            workItemId: f.ids.taskId,
          }),
        )
      ).message,
      /owner is not in the project/,
    );
  });
});
