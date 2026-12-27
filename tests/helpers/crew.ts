import { and, eq } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { startTask } from "@lictory/core/factory/tasks";
import {
  factoryWrite,
  appendEvents,
  lockSession,
  projectSession,
  updateSession,
} from "@lictory/core/factory/store";
import { trackMembers } from "@lictory/core/factory/machines/members";
import type { SessionAgent } from "@lictory/machine-protocol/events";
import { seedWorkspace, withDb } from "./seed";
import { seedAgent, seedRepository, seedMachine } from "./factory";
import { seedModels } from "./model-settings";

export async function crewStory() {
  const w = await seedWorkspace({
    name: "Northwind",
    key: "SHOP",
    users: ["Ada Lovelace", "Grace Hopper"],
    parts: { work: false, factory: true },
  });
  const { organizationId, projectId, owner } = w;
  const repo = await seedRepository(w, "northwind/storefront");
  const forge = await seedAgent(w, "Forge");
  const builder = await seedAgent(w, "Builder");
  const tester = await seedAgent(w, "Tester", { harness: "codex" });
  const reviewer = await seedAgent(w, "Reviewer");
  const machine = await seedMachine(w, "Atlas");
  await seedModels(w);
  const plan = crypto.randomUUID();
  await withDb((db) =>
    db.insert(s.modelConnection).values({
      id: plan,
      organizationId,
      ownerId: owner.id,
      createdById: owner.id,
      name: "Personal plan",
      provider: "plan",
      codingTool: "codex",
      models: [],
      wires: [],
    }),
  );
  await withDb((db) =>
    db.insert(s.machineSignIn).values({
      organizationId,
      connectionId: plan,
      runnerId: machine.id,
      serial: crypto.randomUUID(),
      state: "signed_in",
    }),
  );
  const crew = [builder.id, tester.id, reviewer.id];
  const task = await withDb((db) =>
    startTask(
      db,
      { userId: owner.id },
      {
        organizationId,
        projectId,
        mutationId: crypto.randomUUID(),
        agentId: forge.id,
        repositoryId: repo.id,
        way: "compare",
        crew,
        prompt: "Speed up product search. Keep results in the same order.",
      },
    ),
  );
  const sessionId = task.session.id;
  const generation = 1;
  const attemptId = crypto.randomUUID();
  const at = (seconds: number) =>
    new Date(Date.now() - seconds * 1000).toISOString();
  const base = { organizationId, sessionId, generation };
  const person = (
    id: string,
    name: string,
    status: SessionAgent["status"],
    task: string,
    model: string,
    participantId?: string,
  ): SessionAgent => ({
    id,
    name,
    status,
    task,
    model,
    participantId,
    parentId: id === "lead" ? null : id === "native" ? "builder" : "lead",
    kind: id === "lead" ? "lead" : id === "native" ? "subagent" : "crew",
    codingTool: id === "tester" ? "codex" : "claude",
    isolated: ["builder", "tester", "reviewer"].includes(id),
    tokens: id === "native" ? 550 : 4320,
    startedAt: at(id === "lead" ? 372 : 297),
    endedAt: status === "done" || status === "stopped" ? at(42) : null,
    canMessage: id !== "native" && status !== "done",
    canStop: status === "working" || status === "waiting",
  });
  const members = [
    person(
      "lead",
      "Forge",
      "working",
      "Compare search latency",
      "Sonnet 4.6",
      forge.id,
    ),
    person(
      "builder",
      "Builder",
      "working",
      "Index product names",
      "Opus 4.6",
      builder.id,
    ),
    person("native", "Explorer", "stopped", "Trace the slow query", "Opus 4.6"),
    person(
      "tester",
      "Tester",
      "done",
      "Cache popular searches",
      "GPT-5.4",
      tester.id,
    ),
    person(
      "reviewer",
      "Reviewer",
      "waiting",
      "Check ranking and ties",
      "Sonnet 4.6",
      reviewer.id,
    ),
  ];
  const write = async (finished = false, question = false) =>
    withDb((db) =>
      factoryWrite(db, organizationId, async (tx) => {
        const row = await lockSession(tx, organizationId, sessionId);
        if (!row) throw new Error("Missing session");
        const counts = await trackMembers(
          tx,
          { ...row, generation },
          members.map((m) =>
            finished
              ? {
                  ...m,
                  status: "done",
                  canMessage: false,
                  canStop: false,
                  endedAt: m.endedAt ?? at(2),
                }
              : m,
          ),
        );
        let eventSequence = row.eventSequence;
        if (finished) {
          await tx
            .update(s.agentApproval)
            .set({
              status: "answered",
              decidedById: owner.id,
              decidedAt: new Date(),
              note: "Keep the original order.",
            })
            .where(
              and(
                eq(s.agentApproval.sessionId, sessionId),
                eq(s.agentApproval.organizationId, organizationId),
              ),
            );
          await tx.insert(s.sessionAttempt).values({
            ...base,
            id: attemptId,
            runnerId: machine.id,
            state: "completed",
            reason: "start",
            leaseHash: "sample",
            leaseExpiresAt: new Date(),
            deadline: new Date(),
            inputCursor: 0,
            prompted: 0,
            inputAcked: 0,
            endedAt: new Date(),
          });
          for (const [agentId, costMicroUsd] of [
            [builder.id, 126000],
            [tester.id, 320000],
          ] as const)
            await tx.insert(s.usageRecord).values({
              id: crypto.randomUUID(),
              organizationId,
              sessionId,
              attemptId,
              agentId,
              participantId: agentId,
              source: "gateway",
              costMicroUsd,
            });
        }
        if (!finished && !question) {
          const log: Parameters<typeof appendEvents>[2] = [];
          const message = (memberId: string, text: string) =>
            log.push({ memberId, type: "message", data: { text } });
          message(
            "lead",
            "Search takes **2.3 seconds** for common words. I’ll compare three approaches on the same set of queries.",
          );
          for (const [i, m] of members.filter((m) => m.isolated).entries()) {
            const data = {
              childId: m.id,
              callId: `1:delegate-${m.id}`,
              name: m.name,
              summary: m.task,
            };
            log.push({ memberId: "lead", type: "tool_call", data });
            if (m.status === "done")
              log.push({
                memberId: "lead",
                type: "tool_result",
                data: {
                  ...data,
                  output:
                    "Cache hits take 38 ms. New queries still take two seconds.",
                },
              });
            const file = "src/search.ts";
            const line = [
              "index.lookup(query)",
              "cache.get(query) ?? search(query)",
              "rank(matches, productId)",
            ][i];
            const patch = `@@ -12,2 +12,2 @@\n-  return search(query)\n+  return ${line}\n }`;
            await tx.insert(s.memberWork).values({
              ...base,
              memberId: m.id,
              path: `work/${m.id}`,
              branch: `search/${m.id}`,
              head: String(i + 1).repeat(40),
              base: "a".repeat(40),
              files: [
                {
                  path: file,
                  patch,
                  additions: 1,
                  deletions: 1,
                  status: "modified",
                },
              ],
              patch,
            });
            log.push({
              memberId: m.id,
              type: "command",
              data: {
                command: "bun test search",
                check: true,
                callId: "1:search",
                exitCode: i === 1 ? 1 : 0,
              },
            });
          }
          message(
            "builder",
            "The index keeps the original sort order. I’m checking accents and mixed case.",
          );
          message("native", "The query scans the entire product table.");
          message(
            "reviewer",
            "Two products have the same score. I’m checking which one comes first.",
          );
          message("tester", "Repeated searches now take 38 ms.");
          message(
            "lead",
            "The index looks promising. I’ll check the first search after a restart.",
          );
          eventSequence = await appendEvents(tx, row, log);
        }
        if (question) {
          const detail = {
            memberId: "reviewer",
            agent: { id: "reviewer", name: "Reviewer" },
            tool: null,
            input: null,
          };
          const title = "Should tied products keep their original order?";
          await tx.insert(s.agentApproval).values({
            ...base,
            id: crypto.randomUUID(),
            requestKey: "1:ties",
            title,
            detail,
          });
          eventSequence = await appendEvents(tx, row, [
            {
              memberId: "reviewer",
              type: "approval_request",
              data: { ...detail, requestId: "1:ties", title },
            },
          ]);
        }
        const session = await updateSession(tx, row, {
          ...counts,
          generation,
          eventSequence,
          runnerId: machine.id,
          status: finished ? "completed" : "running",
          startedAt: new Date(at(372)),
          completedAt: finished ? new Date() : null,
          resultSummary: finished
            ? "Selected search/builder because the index made first searches faster without changing the order."
            : null,
        });
        await projectSession(tx, session);
      }),
    );
  await write();
  return {
    ...w,
    sessionId,
    forge,
    ask: () => write(false, true),
    finish: () => write(true),
  };
}
