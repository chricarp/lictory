import {
  integrated,
  unfinishedTasks,
  waitAtEnd,
} from "@lictory/core/factory/task-tree";
import type { z } from "zod";
import { agentSession } from "@lictory/core/contracts/state-machines";
import { requireStep } from "@lictory/core/domain/errors";
import type { Database } from "@lictory/core/domain/service";
import { asChosen } from "@lictory/core/factory/chosen-model";
import {
  endAttempt,
  messagesAfter,
  pendingApprovals,
  reportedUsage,
  stopped,
} from "@lictory/core/factory/machines/attempts";
import {
  invalid,
  MachineError,
  type Attempt,
  type Machine,
} from "@lictory/core/factory/machines/base";
import {
  withLease,
  type Held,
  type Lease,
} from "@lictory/core/factory/machines/lease";
import {
  because,
  giveBack,
  moveSession,
  park,
} from "@lictory/core/factory/machines/recovery";
import { blameVersion } from "@lictory/core/factory/machines/versions";
import { recordPublication } from "@lictory/core/factory/machines/work";
import type { SessionCompletion } from "@lictory/core/factory/ports";
import {
  agentOf,
  notifyFinished,
  publishBranch,
  threadEvent,
} from "@lictory/core/factory/sessions";
import {
  appendEvents,
  projectSession,
  updateSession,
} from "@lictory/core/factory/store";
import { passes } from "@lictory/machine-protocol/causes";
import type {
  finishRequest,
  releaseRequest,
} from "@lictory/machine-protocol/protocol";
import { tr } from "@lictory/core/i18n/text";

// How an attempt ends, in its machine's words.

type Body<T extends z.ZodType> = Omit<z.output<T>, "leaseToken">;
type Finish = Body<typeof finishRequest>;

function requireAll(held: Attempt, lastSeq: number) {
  if (lastSeq !== held.acceptedSequence)
    throw new MachineError(
      "sequence_gap",
      "Send every event before the end.",
      held.acceptedSequence,
    );
}

// The change goes on as every other session's: Code opens the pull request
// after this commit, and the worker does if this process dies first.
async function publication(
  { tx, session }: Pick<Held, "tx" | "session">,
  summary: string | null,
): Promise<SessionCompletion> {
  const agent = await agentOf(tx, session);
  return {
    organizationId: session.organizationId,
    sessionId: session.id,
    agentId: session.agentId,
    ownerId: agent.ownerId,
    agentName: agent.name,
    agentHandle: agent.handle,
    requestedById: session.requestedById,
    projectId: session.projectId,
    workItemId: session.workItemId,
    repositoryId: session.repositoryId,
    repositoryUrl: session.repositoryUrl,
    baseBranch: session.baseBranch,
    branch: session.branch!,
    title: session.title,
    summary,
    attempt: session.attempts,
  };
}

// It said so before and never got the answer.
const endedByItself = (held: Attempt) => held.state !== "lost";

export async function finished(
  db: Database,
  by: Machine,
  lease: Lease,
  input: Finish,
) {
  const result = await withLease(
    db,
    by,
    lease,
    async (on) => {
      const { tx, held, publish } = on;
      let { session } = on;
      requireAll(held, input.lastSeq);
      if (
        input.pushed &&
        (session.readOnly || input.pushed.branch !== session.branch)
      )
        throw invalid("The pushed branch is not this session's branch.");
      if (input.usage) held.reportedUsage = reportedUsage(held, input.usage);
      if (held.stopping) return void (await stopped(tx, session, held));
      const released = { state: "released" as const };
      const cause =
        input.outcome === "failed" ? (input.cause ?? "agent") : null;
      if (cause && passes(cause))
        return giveBack(
          tx,
          session,
          held,
          { ...released, cause, text: input.error ?? "" },
          publish,
        );
      if (cause === "agent" && held.trouble)
        return giveBack(
          tx,
          session,
          held,
          { ...released, ...because(held.trouble) },
          publish,
        );
      const blamed =
        input.neverBegan &&
        (await blameVersion(
          tx,
          held,
          asChosen(await agentOf(tx, session), session).harness,
        ));
      if (blamed)
        return giveBack(
          tx,
          session,
          held,
          { ...released, cause: "node", text: blamed },
          publish,
        );

      const kept = await recordPublication({ tx, session, held }, input);
      const summary = input.summary ?? session.resultSummary;
      const said = {
        ...kept,
        resultSummary: summary,
      };
      const completed = input.outcome === "completed";
      const asked = completed && (await pendingApprovals(tx, session));
      if (completed && !asked && !session.taskWait) {
        const taskWait = await waitAtEnd(
          tx,
          session,
          held.createdAt,
          input.mergedTaskHeads ?? [],
        );
        if (taskWait) session = await updateSession(tx, session, { taskWait });
      }
      if (completed && (session.taskWait || asked)) {
        requireStep(agentSession, session.status, "requeue");
        const used = await endAttempt(tx, session, held, "released", null, {
          keepRequests: true,
        });
        return park(
          tx,
          await updateSession(tx, session, { ...said, ...used }),
          held,
          {},
          publish,
        );
      }
      // Said while the agent was finishing: it goes back for it.
      const unread =
        input.outcome === "completed" &&
        (
          await messagesAfter(
            tx,
            session,
            Math.max(held.inputAcked, held.prompted),
            held.id,
          )
        ).length > 0;
      const used = await endAttempt(
        tx,
        session,
        held,
        input.outcome,
        input.error,
        { cause },
      );
      if (unread) {
        requireStep(agentSession, session.status, "requeue");
        await moveSession(
          tx,
          session,
          {
            ...said,
            ...used,
            status: "queued",
            nextReason: "follow_up",
            handoff: null,
            recoveries: 0,
            runnerId: null,
          },
          {
            phase: "requeued",
            message: tr("Somebody wrote while it finished."),
          },
          publish,
        );
        return;
      }
      requireStep(agentSession, session.status, "finish");
      const change = input.pushed;
      const onHost =
        input.outcome === "completed" &&
        change !== null &&
        !input.held &&
        ["updated", "unchanged", undefined].includes(input.publication);
      const warning = await unfinishedTasks(
        tx,
        session,
        onHost ? input.mergedTaskHeads : [],
      );
      if (warning && completed)
        said.resultSummary = [warning, summary].filter(Boolean).join("\n\n");
      const failure = input.error?.trim()
        ? input.error
        : tr("The agent stopped with an error.");
      const error = completed
        ? null
        : [warning, failure].filter(Boolean).join("\n\n");
      const eventSequence = await appendEvents(tx, session, [
        ...(said.resultSummary && said.resultSummary !== session.resultSummary
          ? [{ type: "summary" as const, data: { text: said.resultSummary } }]
          : []),
        {
          type: "status",
          data: {
            phase: input.outcome,
            status: input.outcome,
            ...((error ?? input.held) && { message: error ?? input.held }),
            ...(input.publication && { publication: input.publication }),
          },
        },
      ]);
      const pendingPublication =
        onHost && (!session.startedBySessionId || session.taskPullRequest)
          ? await publication({ tx, session }, summary)
          : null;
      const now = new Date();
      const row = await updateSession(
        tx,
        session,
        {
          ...said,
          ...used,
          status: input.outcome,
          taskWait: null,
          error,
          cause,
          recoveries: 0,
          ...(onHost &&
            (await integrated(tx, session, input.mergedTaskHeads ?? []))),
          headSha: onHost ? change.headSha : null,
          pendingPublication,
          publicationDueAt: pendingPublication ? now : null,
          eventSequence,
          completedAt: now,
        },
        now,
      );
      await projectSession(tx, row);
      await notifyFinished(tx, row);
      publish(threadEvent(row, "status"));
      return pendingPublication ? row : undefined;
    },
    endedByItself,
  );
  if (result) await publishBranch(db, by.organizationId, result.id, new Date());
}

export const released = (
  db: Database,
  by: Machine,
  lease: Lease,
  input: Body<typeof releaseRequest>,
) =>
  withLease(
    db,
    by,
    lease,
    async ({ tx, session: before, held, publish }) => {
      let session = before;
      const state = "released" as const;
      if (
        input.parked &&
        !held.stopping &&
        agentSession.allows(session.status, "requeue")
      ) {
        const kept = await endAttempt(tx, session, held, state, null, {
          keepRequests: true,
        });
        // Whoever spoke while it was being saved had it going again.
        if (session.status === "waiting" || session.taskWait)
          return park(tx, session, held, kept, publish);
        await moveSession(
          tx,
          session,
          {
            ...kept,
            status: "queued",
            nextReason: "answer",
            runnerId: null,
            notBefore: null,
          },
          { phase: "requeued" },
          publish,
        );
        return;
      }
      if (input.done) {
        await recordPublication(
          { tx, session, held },
          { publication: "kept", pushed: null },
        );
        session = await updateSession(tx, session, {
          resultSummary: input.done.summary ?? session.resultSummary,
        });
      }
      const blamed =
        input.neverBegan &&
        !held.trouble &&
        !(input.cause && passes(input.cause)) &&
        (await blameVersion(
          tx,
          held,
          asChosen(await agentOf(tx, session), session).harness,
        ));
      await giveBack(
        tx,
        session,
        held,
        blamed
          ? { state, cause: "node", text: blamed }
          : {
              state,
              cause: input.cause ?? null,
              text: input.reason,
              done: !!input.done,
              // The machine only guesses that it was Lictory. What its model
              // said last is known here.
              ...(input.cause === "hub" &&
                held.trouble &&
                because(held.trouble)),
            },
        publish,
      );
    },
    endedByItself,
  );
