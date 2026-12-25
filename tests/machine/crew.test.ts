import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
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
              { run: "git branch --show-current > /shift/tmp/built" },
              { hold: "/shift/tmp/build" },
            ],
            [{ crew: "child" }, { model: true }, { hold: "/shift/tmp/never" }],
          ],
        },
        { hold: "/shift/tmp/merge" },
        { run: 'git merge --no-edit "$(cat /shift/tmp/built)"' },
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
      await w.pass(id, "/shift/tmp/build");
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
      await w.pass(id, "/shift/tmp/merge");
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
              { hold: "/shift/tmp/never" },
            ],
          ],
          recover: true,
        },
        { write: "alternative.txt", text: "lead" },
        { hold: "/shift/tmp/compare" },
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
        return tree?.patch?.includes("solution.txt");
      });
      first.kill("SIGKILL");
      await until(() => !w.containers().length, 25_000);
      await w.machine("restore");
      await w.reach(id, async () => (await w.attempts(id)).length === 2);
      await w.pass(id, "/shift/tmp/compare");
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
        { hold: "/shift/tmp/reviewed" },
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
      await w.pass(id, "/shift/tmp/reviewed");
      await w.completed(id);
      assert.equal(await w.file(id, "rounding.txt"), "nearest");
    },
  );
});
