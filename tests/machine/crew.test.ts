import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, before, describe, test } from "node:test";
import { openBytes } from "@lictory/core/lib/credentials";
import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { memberChange } from "@lictory/core/factory/machines/candidates";
import { addAgent } from "@lictory/core/factory/machines/machines.test-helper";
import {
  sendSessionMessage,
  interruptSession,
} from "@lictory/core/factory/sessions";
import { updateAgent } from "@lictory/core/factory/agents";
import { finishing, until } from "@lictory/machine/test/check.test-helper";
import { buildWith, clear, image, openWorld } from "./world";

void describe("A crew in one engine", { skip: !image }, () => {
  finishing();
  before(() => buildWith(`one-crew-${process.pid}`), { timeout: 120_000 });
  after(clear, { timeout: 60_000 });
  void test(
    "two models, a steered worktree and a stopped child produce one pull request",
    { timeout: 155_000 },
    async () => {
      const w = await openWorld();
      const { db, agent } = w;
      const { organizationId, ownerId } = agent;
      const actor = { userId: ownerId, agent: null };
      const builder = await addAgent(db, organizationId, ownerId, {
        name: "Builder",
        model: "small",
      });
      const reviewer = await addAgent(db, organizationId, ownerId, {
        name: "Reviewer",
        model: "big",
      });
      await updateAgent(db, ownerId, organizationId, agent.id, {
        crew: [builder.id, reviewer.id],
        way: "crew",
      });
      await w.machine("crew");
      const id = await w.task([
        {
          crew: [
            [
              { crew: "child" },
              { model: true },
              { write: "built.txt", text: "Built" },
              { commit: "Build" },
              { run: "git branch --show-current > /lictory/tmp/built" },
              { hold: "/lictory/tmp/build" },
            ],
            [
              { crew: "child" },
              { model: true },
              { hold: "/lictory/tmp/never" },
            ],
          ],
        },
        { hold: "/lictory/tmp/merge" },
        { run: 'git merge --no-edit "$(cat /lictory/tmp/built)"' },
        { say: "Integrated the builder." },
      ]);
      const members = () =>
        db
          .select()
          .from(s.sessionMember)
          .where(
            and(
              eq(s.sessionMember.organizationId, organizationId),
              eq(s.sessionMember.sessionId, id),
            ),
          );
      await w.reach(
        id,
        async () => {
          const live = (await members())
            .map((m) => m.data)
            .filter((m) => m.kind === "crew" && m.canStop);
          return (
            live.length === 2 &&
            live.some((m) => m.name === "Builder" && m.isolated) &&
            w.provider.seen.length >= 2
          );
        },
        45_000,
      );
      const find = async (name: string) =>
        (await members()).find((m) => m.data.name === name)!.data;
      const child = await find("Builder");
      assert.equal(child.isolated, true);
      await sendSessionMessage(db, actor, {
        organizationId,
        sessionId: id,
        memberId: child.id,
        text: "Check the rounding before you finish.",
      });
      await interruptSession(db, actor, {
        organizationId,
        sessionId: id,
        memberId: (await find("Reviewer")).id,
      });
      await w.pass(id, "/lictory/tmp/build");
      await w.reach(
        id,
        async () =>
          (await w.events(id)).some(
            (e) =>
              e.memberId === child.id &&
              e.type === "message" &&
              JSON.stringify(e.data).includes("Check the rounding"),
          ),
        25000,
      );
      await w.pass(id, "/lictory/tmp/merge");
      await w.completed(id);
      assert.equal((await find("Reviewer")).status, "stopped");
      assert.ok((await find("Builder")).tokens);
      assert.ok((await find("Reviewer")).tokens);
      assert.equal(await w.file(id, "built.txt"), "Built");
      const candidate = await memberChange(db, actor, {
        organizationId,
        sessionId: id,
        generation: 1,
        memberId: child.id,
      });
      assert.ok(candidate.patch?.includes("built.txt"));
      assert.equal(candidate.tokens, 1240);
      assert.equal(candidate.member.participantId, builder.id);
      await w.reach(id, async () => (await w.pulls()).length === 1);
    },
  );

  void test(
    "compare keeps an isolated draft across a dead machine",
    { timeout: 155_000 },
    async () => {
      const w = await openWorld({ leaseSeconds: 6 });
      const { db, agent } = w;
      const { organizationId, ownerId } = agent;
      const builder = await addAgent(db, organizationId, ownerId, {
        name: "Builder",
        model: "small",
      });
      await updateAgent(db, ownerId, organizationId, agent.id, {
        crew: [builder.id],
        way: "compare",
      });
      const first = await w.machine("compare");
      const id = await w.task([
        {
          crew: [
            [
              { crew: "child" },
              { write: "solution.txt", text: "{attempt}" },
              { hold: "/lictory/tmp/never" },
            ],
          ],
          recover: true,
        },
        { write: "alternative.txt", text: "lead" },
        { hold: "/lictory/tmp/compare" },
        {
          run: 'set -e; dir=$(git worktree list --porcelain | sed -n "s/^worktree //p" | tail -1); test -s alternative.txt; test -s "$dir/solution.txt"; rm alternative.txt; git -C "$dir" add solution.txt; git -C "$dir" commit -m Candidate; git merge --no-edit "$(git -C "$dir" rev-parse HEAD)"; test -s solution.txt',
        },
        {
          say: "Selected the builder branch because it keeps the original attempt id.",
        },
      ]);
      await w.reach(id, async () => {
        const [tree] = await db
          .select({ patch: s.memberWork.patch })
          .from(s.memberWork)
          .where(eq(s.memberWork.sessionId, id));
        // A member's news travels apart from its work, at most once a second.
        const known = await db
          .select()
          .from(s.sessionMember)
          .where(eq(s.sessionMember.sessionId, id));
        return (
          tree?.patch?.includes("solution.txt") &&
          known.some((m) => m.data.isolated)
        );
      });
      first.kill("SIGKILL");
      await until(() => !w.containers().length, 25_000);
      await w.machine("restore");
      await w.reach(id, async () => (await w.attempts(id)).length === 2);
      await w.pass(id, "/lictory/tmp/compare");
      await w.completed(id);
      const [lost, won] = await w.attempts(id);
      assert.deepEqual([lost!.state, won!.state], ["lost", "completed"]);
      assert.equal(await w.file(id, "solution.txt"), lost!.id);
      const members = await db
        .select()
        .from(s.sessionMember)
        .where(eq(s.sessionMember.sessionId, id));
      assert.ok(members.some((m) => m.generation === 1 && m.data.isolated));
      assert.ok(
        members.some((m) => m.generation === 2 && m.data.kind === "lead"),
      );
      assert.ok(
        members.every((m) => !m.data.canStop && m.data.status !== "working"),
      );
    },
  );
  void test(
    "review asks a non-author about the lead's change and fixes its finding",
    { timeout: 110_000 },
    async () => {
      const w = await openWorld();
      const { db, agent } = w;
      const { organizationId, ownerId } = agent;
      const reviewer = await addAgent(db, organizationId, ownerId, {
        name: "Reviewer",
        model: "small",
      });
      await updateAgent(db, ownerId, organizationId, agent.id, {
        crew: [reviewer.id],
        way: "review",
      });
      await w.machine("review");
      const id = await w.task([
        { write: "rounding.txt", text: "truncate" },
        { commit: "First solution" },
        {
          review: true,
          crew: [
            [
              { crew: "child" },
              { run: "grep -q truncate rounding.txt && echo Round to nearest" },
            ],
          ],
        },
        { hold: "/lictory/tmp/reviewed" },
        { write: "rounding.txt", text: "nearest" },
        { say: "Fixed rounding. No open findings." },
      ]);
      await w.reach(id, async () =>
        (await w.events(id)).some(
          (e) =>
            e.type === "message" &&
            e.data.agent &&
            String(e.data.text).includes("Round to nearest"),
        ),
      );
      await w.pass(id, "/lictory/tmp/reviewed");
      await w.completed(id);
      assert.equal(await w.file(id, "rounding.txt"), "nearest");
    },
  );
  void test(
    "two lost machines preserve the lead and healthy drafts despite a damaged checkout, duplicate rows and a deleted ref",
    { timeout: 210_000 },
    async () => {
      const w = await openWorld({ leaseSeconds: 6 });
      const { db, agent } = w;
      const { organizationId, ownerId } = agent;
      const crew = [];
      for (const name of ["Alpha", "Beta", "Gamma"]) {
        const helper = await addAgent(db, organizationId, ownerId, {
          name,
          model: "small",
        });
        crew.push(helper.id);
      }
      await updateAgent(db, ownerId, organizationId, agent.id, {
        crew,
        way: "compare",
      });
      const first = await w.machine("original");
      const code = `remember-${crypto.randomUUID()}`;
      const id = await w.task([
        { remember: code },
        {
          crew: ["broken.txt", "solution.txt", "other.txt"].map((write) => [
            { crew: "child" },
            { write, text: "{attempt}" },
            {
              hold:
                write === "other.txt"
                  ? "/lictory/tmp/reply"
                  : "/lictory/tmp/never",
            },
          ]),
          isolateAll: true,
          recover: true,
        },
        { write: "lead.txt", text: "{attempt}", once: true },
        { hold: "/lictory/tmp/end" },
        { say: "The healthy drafts are here." },
      ]);
      const own = (table: typeof s.memberWork | typeof s.sessionConversation) =>
        and(eq(table.organizationId, organizationId), eq(table.sessionId, id));
      const trees = () =>
        db.select().from(s.memberWork).where(own(s.memberWork));
      const later = `check-${crypto.randomUUID()}`;
      const remembered = async (attempt: string) => {
        const [row] = await db
          .select({
            id: s.sessionConversation.attemptId,
            archive: s.sessionConversation.archive,
          })
          .from(s.sessionConversation)
          .where(own(s.sessionConversation));
        if (row?.id !== attempt) return false;
        // The engine has a message before the member reads it, so only what
        // the agents themselves remember counts.
        const kept = openBytes(
          organizationId,
          "session.conversation",
          id,
          row.archive,
        );
        return execFileSync(
          "tar",
          ["-xzO", "--wildcards", "home/.claude/projects/*"],
          { input: kept.subarray(kept.indexOf("\n") + 1), maxBuffer: 1e9 },
        ).includes(later);
      };
      await w.reach(
        id,
        async () =>
          (await trees()).filter((t) => t.patch?.includes(".txt")).length === 3,
      );
      const original = (await w.attempts(id))[0]!.id;
      const saved = await trees();
      const bad = saved.find((t) => t.patch?.includes("broken.txt"))!;
      const healthy = saved.filter((t) => t !== bad);
      const folder = (path: string) => "/lictory/engine/worktrees/" + path;
      await w.inside(
        id,
        `echo damaged > '${folder(bad.path)}/.git'; echo newer > /lictory/workspace/new.txt; for dir in ${healthy.map((t) => "'" + folder(t.path) + "'").join(" ")}; do echo later > "$dir/later"; done`,
      );
      await sendSessionMessage(
        db,
        { userId: ownerId, agent: null },
        {
          organizationId,
          sessionId: id,
          memberId: healthy.find((t) => t.patch?.includes("other.txt"))!
            .memberId,
          text: later,
        },
      );
      await w.pass(id, "/lictory/tmp/reply");
      await w.reach(id, async () => (await w.said(id)).includes(later));
      await w.reach(
        id,
        async () =>
          (await trees()).filter((t) => t.patch?.includes("later")).length ===
            2 &&
          (await w.told(id)).includes(".tar.gz") &&
          (await remembered(original)),
      );
      await w.saved(id, "new.txt");
      const restart = async (machine: typeof first, name: string) => {
        machine.kill("SIGKILL");
        await until(() => !w.containers().length, 25_000);
        const next = await w.machine(name);
        await w.reach(
          id,
          async () =>
            (await w.attempts(id)).at(-1)?.machine === name &&
            (await w.inside(id, "cat /lictory/engine/kept.json")).includes(
              "thread",
            ),
        );
        assert.equal(
          await w.inside(id, "cat /lictory/workspace/lead.txt"),
          original,
        );
        assert.equal(
          await w.inside(id, "cat /lictory/workspace/new.txt"),
          "newer",
        );
        for (const t of healthy) {
          const file = t.patch!.includes("solution.txt")
            ? "solution.txt"
            : "other.txt";
          assert.equal(
            await w.inside(id, `cat '${folder(t.path)}/${file}'`),
            original,
          );
          assert.equal(
            await w.inside(id, `cat '${folder(t.path)}/later'`),
            "later",
          );
        }
        const history = await w.inside(
          id,
          "cat /lictory/home/.claude/projects/scripted/*",
        );
        assert.ok(history.includes(code));
        assert.ok(history.includes(later));
        return next;
      };
      await db.insert(s.memberWork).values([
        { ...bad, memberId: "earlier-child", savedAt: new Date(0) },
        {
          ...bad,
          memberId: "conflict",
          path: "nested",
          branch: bad.branch + "/nested",
          savedAt: new Date(0),
        },
      ]);
      const second = await restart(first, "second");
      const middle = (await w.attempts(id))[1]!.id;
      await w.reach(
        id,
        async () =>
          (await remembered(middle)) && (await w.told(id)).includes("conflict"),
      );
      assert.ok(bad.ref);
      w.git("update-ref", "-d", bad.ref);
      w.git("reflog", "expire", "--expire=now", "--all");
      w.git("repack", "-Ad");
      w.git("prune", "--expire=now");
      await restart(second, "third");
      await w.reach(id, async () =>
        (await w.told(id)).includes("saved commit could not be read"),
      );
      await w.pass(id, "/lictory/tmp/end");
      await w.completed(id);
      assert.deepEqual(
        (await w.attempts(id)).map((t) => t.state),
        ["lost", "lost", "completed"],
      );
    },
  );
});
