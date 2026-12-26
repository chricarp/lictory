import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { updateAgent } from "@lictory/core/factory/agents";
import { cancelSession } from "@lictory/core/factory/sessions";
import { addAgent } from "@lictory/core/factory/machines/machines.test-helper";
import { finishing } from "@lictory/machine/test/check.test-helper";
import { buildWith, clear, image, openWorld } from "./world";

void describe("Tasks on separate machines", { skip: !image }, () => {
  finishing();
  before(() => buildWith("one-tasks"), { timeout: 120000 });
  after(clear, { timeout: 60000 });
  async function setup() {
    const w = await openWorld();
    const { db, agent } = w;
    const { organizationId, ownerId } = agent;
    const actor = { userId: ownerId };
    await updateAgent(db, ownerId, organizationId, agent.id, {
      mayStartTasks: true,
    });
    const child = await addAgent(db, organizationId, ownerId, {
      name: "Builder",
      runtimeMode: "auto-accept-edits",
    });
    const children = (id: string) =>
      db
        .select()
        .from(s.agentSession)
        .where(
          and(
            eq(s.agentSession.organizationId, organizationId),
            eq(s.agentSession.startedBySessionId, id),
          ),
        );
    const start = (title: string, steps: object[]) => ({
      use: "lictory",
      tool: "startAgentTask",
      with: {
        organizationId,
        agentId: child.id,
        title,
        prompt: "Build this.\n\n```steps\n" + JSON.stringify(steps) + "\n```",
      },
    });
    const wait = {
      use: "lictory",
      tool: "waitForAgentTasks",
      with: { organizationId, mode: "all" },
    };
    await w.machine("one", { LICTORY_MACHINE_SLOTS: "1" });
    await w.machine("two", { LICTORY_MACHINE_SLOTS: "1" });
    const finished = async (id: string) => {
      await w.reach(id, async () =>
        ["completed", "failed", "canceled"].includes(
          (await w.session(id)).status,
        ),
      );
      const session = await w.session(id);
      assert.equal(session.status, "completed", (await w.said(id)).slice(-600));
    };
    return {
      ...w,
      organizationId,
      actor,
      children,
      startTask: start,
      wait,
      finished,
    };
  }
  void test(
    "two branches, one resumed conversation and one pull request",
    { timeout: 180000 },
    async () => {
      const w = await setup();
      const build = (name: string) =>
        w.startTask(name, [
          { write: name, text: name },
          { commit: "Make " + name },
          { hold: "/lictory/tmp/go" },
          { say: "Built " + name },
        ]);
      const code = "remember-" + crypto.randomUUID();
      const id = await w.task([
        { remember: code },
        build("one.txt"),
        build("two.txt"),
        w.wait,
      ]);
      await w.reach(
        id,
        async () => {
          const tasks = await w.children(id);
          return (
            !!(await w.session(id)).parkedAt &&
            tasks.length === 2 &&
            tasks.every((t) => t.status === "running")
          );
        },
        60000,
      );
      const tasks = await w.children(id);
      assert.equal(new Set(tasks.map((t) => t.runnerId)).size, 2);
      assert.equal((await w.session(id)).runnerId, null);
      for (const child of tasks) await w.pass(child.id, "/lictory/tmp/go");
      await w.finished(id);
      assert.ok((await w.said(id)).includes("I remember " + code));
      assert.deepEqual(
        (await w.attempts(id)).map((a) => a.state),
        ["released", "completed"],
      );
      for (const name of ["one.txt", "two.txt"])
        assert.equal(await w.file(id, name), name);
      assert.equal(await w.file(id, "combined.txt"), "Together.");
      await w.reach(id, async () => (await w.pulls()).length === 1);
      await w.reach(
        id,
        async () => {
          const rows = await w.db
            .select()
            .from(s.codeWorkLink)
            .where(
              and(
                eq(s.codeWorkLink.organizationId, w.organizationId),
                eq(s.codeWorkLink.target, "pull_request"),
                eq(s.codeWorkLink.agentSessionId, id),
              ),
            );
          return (
            rows.length === 3 &&
            tasks.every((t) => rows.some((r) => r.workItemId === t.workItemId))
          );
        },
        15000,
      );
      assert.ok(
        (await w.children(id)).every(
          (t) => t.headSha && !t.pullRequestId && !t.pendingPublication,
        ),
      );
    },
  );
  void test(
    "failure reaches the lead and stopping a parked lead stops its children",
    { timeout: 180000 },
    async () => {
      const w = await setup();
      const failure = await w.task([
        w.startTask("Broken", [
          { hold: "/lictory/tmp/fail" },
          { fail: "Broken rounding." },
        ]),
        w.wait,
      ]);
      await w.reach(
        failure,
        async () => !!(await w.session(failure)).parkedAt,
        50000,
      );
      await w.pass((await w.children(failure))[0]!.id, "/lictory/tmp/fail");
      await w.finished(failure);
      const handoff = await w.said(failure);
      const task = w.startTask("Long task", [{ hold: "/lictory/tmp/never" }]);
      const id = await w.task([task, task, w.wait]);
      await w.reach(id, async () => !!(await w.session(id)).parkedAt, 50000);
      await cancelSession(w.db, w.actor, {
        organizationId: w.organizationId,
        sessionId: id,
      });
      const rows = await w.children(id);
      assert.equal(rows.length, 2);
      assert.ok(rows.every((t) => t.status === "canceled"));
      await w.reach(id, async () => !w.containers().length);
      assert.match(handoff, /Result: failed/);
    },
  );
});
