import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import {
  createSampleProject,
  startSampleTask,
  removeSampleProject,
} from "@lictory/core/factory/sample";
import { createCodeService } from "@lictory/core/code/service";
import { getSpend } from "@lictory/core/gateway/usage";
import { finishing } from "@lictory/machine/test/check.test-helper";
import { buildWith, clear, image, openWorld } from "./world";

void describe("A first run without a code host", { skip: !image }, () => {
  finishing();
  before(() => buildWith("one-sample"), { timeout: 120_000 });
  after(clear, { timeout: 60_000 });
  void test(
    "three changes on two machines build on the approved history",
    { timeout: 300_000 },
    async () => {
      const w = await openWorld({ leaseSeconds: 30 });
      const { db, agent } = w;
      const { organizationId, ownerId: userId } = agent;
      const actor = { userId, surface: "web" as const };
      const code = createCodeService(db);
      await db
        .delete(s.codeRepositoryProject)
        .where(eq(s.codeRepositoryProject.organizationId, organizationId));
      await db
        .delete(s.codeRepository)
        .where(eq(s.codeRepository.organizationId, organizationId));
      await db
        .delete(s.codeConnection)
        .where(eq(s.codeConnection.organizationId, organizationId));
      w.host(false);
      const { projectId, items } = await createSampleProject(
        db,
        userId,
        organizationId,
      );
      const first = await w.machine("morning");
      let previous: string | null = null;
      for (const [index, workItemId] of items.entries()) {
        if (index === 1) {
          first.kill("SIGTERM");
          await w.machine("evening");
        }
        const {
          session: { id },
        } = await startSampleTask(db, userId, {
          organizationId,
          agentId: agent.id,
          workItemId,
        });
        await w.reach(id, async () => !!(await w.session(id)).completedAt);
        assert.equal(
          (await w.session(id)).status,
          "completed",
          (await w.told(id)).slice(-3000),
        );
        const session = await w.session(id);
        assert.equal(
          (await w.attempts(id))[0]?.machine,
          index === 0 ? "morning" : "evening",
        );
        if (previous) assert.equal(session.baseSha, previous);
        assert.ok(session.headSha, await w.told(id));
        if (index) assert.ok(session.agentCount > 1, await w.told(id));
        await w.reach(
          id,
          async () => !!(await w.session(id)).pullRequestId,
          20000,
        );
        const pullRequestId = (await w.session(id)).pullRequestId!;
        const pr = await code.getPullRequest(
          actor,
          organizationId,
          pullRequestId,
        );
        assert.equal(pr.checks.state, "success", await w.told(id));
        const shown = await code.getPullRequestFiles(
          actor,
          organizationId,
          pullRequestId,
        );
        assert.equal(shown.headSha, session.headSha);
        assert.ok(shown.files.length);
        if (index === 2) {
          const [other] = await db
            .select({ patch: s.memberWork.patch })
            .from(s.memberWork)
            .where(
              and(
                eq(s.memberWork.organizationId, organizationId),
                eq(s.memberWork.sessionId, id),
              ),
            );
          assert.match(other?.patch ?? "", /progress/);
          assert.ok(
            shown.files.some((f) => f.patch?.includes("<meter")),
            JSON.stringify(shown.files),
          );
        }
        const change = {
          organizationId,
          pullRequestId,
          expectedHeadSha: shown.headSha,
        };
        await code.reviewPullRequest(actor, { ...change, decision: "approve" });
        await code.merge(actor, change);
        await w.reach(
          id,
          async () =>
            (await code.getPullRequest(actor, organizationId, pullRequestId))
              .state === "merged",
          20000,
        );
        const [delivery] = await db
          .select({ category: s.workflowStatus.category })
          .from(s.workItem)
          .innerJoin(
            s.workflowStatus,
            eq(s.workflowStatus.id, s.workItem.statusId),
          )
          .where(
            and(
              eq(s.workItem.organizationId, organizationId),
              eq(s.workItem.id, workItemId),
            ),
          );
        assert.equal(delivery?.category, "done");
        previous = shown.headSha;
      }
      await removeSampleProject(db, userId, organizationId, projectId);
      const spend = await getSpend(db, userId, {
        organizationId,
        group: "project",
        projectId,
      });
      assert.equal(spend.rows[0]?.label, "Daylight · Removed sample");
      assert.ok(spend.total.calls >= 5);
      for (const table of [
        s.agentSession,
        s.codeBundle,
        s.memberWork,
        s.sessionWork,
        s.sessionChange,
        s.sessionAttempt,
        s.gatewayKey,
        s.codeEntity,
      ]) {
        assert.equal(
          (
            await db
              .select()
              .from(table)
              .where(eq(table.organizationId, organizationId))
          ).length,
          0,
        );
      }
      const remaining = await db
        .select()
        .from(s.factoryEntity)
        .where(eq(s.factoryEntity.organizationId, organizationId));
      assert.ok(remaining.every((e) => !e.sessionId && !e.workItemId));
    },
  );
});
