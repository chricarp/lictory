import { askingAgent } from "@lictory/platform/components/factory/crew";
import {
  asksPermission,
  type SessionEntity,
} from "@lictory/core/factory/entities";
import type { CodePullRequestEntity } from "@lictory/core/code/entities";
import { reviewState } from "@lictory/core/code/merge-rules";
import type { StatusTone } from "@lictory/ui/status-chip";
import type { Conversation } from "@lictory/platform/components/factory/conversation";
import { changeNoun } from "@lictory/platform/lib/change-noun";
import { firstName, sessionWait } from "@lictory/platform/lib/session-state";

const numbered = (change: WorkChange) => {
  const noun = changeNoun(change.provider);
  return `${noun[0]!.toUpperCase()}${noun.slice(1)} #${change.number}`;
};

// Where a piece of work stands, in one sentence, and the one thing to do
// next. The page's header says it, whatever tab is open.

export type WorkTab = "overview" | "activity" | "changes" | "workspace";

export type WorkAction =
  // Go to the place where the decision is made.
  | { kind: "answer" | "publish" | "review" | "merge"; label: string }
  | { kind: "wait"; label: string; settings?: string; canStop: boolean }
  // Done from the header itself.
  | { kind: "stop" | "retry" | "start"; label: string }
  // The agent's question about the specification, in its discussion.
  | { kind: "discuss"; label: string }
  // Dispatched work is retried from the project's queue.
  | { kind: "queue"; label: string }
  // Opens the composer with these words in it.
  | { kind: "sendBack"; label: string; text: string };

// Who has to act for the work to go on.
export type WorkTurn = "you" | "others" | "agent" | "nobody" | "over";

export type WorkState = {
  label: string;
  turn: WorkTurn;
  detail?: string;
  tone: StatusTone;
  // Something is in motion.
  moving?: boolean;
  action: WorkAction | null;
  // The tab that shows it.
  tab: WorkTab;
  sessionId?: string;
  changeId?: string;
};

export type WorkSession = Pick<
  SessionEntity,
  | "id"
  | "status"
  | "createdAt"
  | "completedAt"
  | "parentSessionId"
  | "readOnly"
  | "agentCount"
  | "approvals"
  | "reason"
  | "saved"
  | "mayPublish"
  | "parked"
  | "waitingForTasks"
  | "startedBySessionId"
  | "waitingFor"
  | "error"
  | "startedByPolicy"
>;

export type WorkChange = Pick<
  CodePullRequestEntity,
  | "id"
  | "provider"
  | "number"
  | "state"
  | "draft"
  | "headSha"
  | "baseBranch"
  | "checks"
  | "mergeable"
  | "mergedAt"
  | "reviewDecision"
  | "reviews"
  | "hostCreatedAt"
  | "agentSessionId"
>;

export type WorkFacts<
  S extends WorkSession = WorkSession,
  C extends WorkChange = WorkChange,
> = {
  archived: boolean;
  // The delivery status, in the project's words, and its meaning.
  status: { name: string; category: string | undefined };
  // What the specification waits for ("In review"); null when it is agreed,
  // and for work without one.
  specification: { label: string; tone: StatusTone } | null;
  agreed: boolean;
  conversation: Conversation<S> | undefined;
  change: C | undefined;
  // Another agent holds the item from outside, through its own client.
  heldBy: string | null;
  // The agent that holds the item waits for an answer about the text it was
  // agreed against: this one, or the specification named by "on".
  question: { from: string; on: string | null } | null;
  agentName(session: S): string;
  // I answer this session's agent: I started it or the agent is mine.
  mine(session: S): boolean;
  // Who answers it, when I do not.
  decider(session: S): string;
  noMachine(session: S): boolean;
  // Lictory asked the code host to merge, or to open the pull request.
  merging: boolean;
  opening: boolean;
  // Autopilot merges it by itself.
  autopilot: boolean;
  canReview: boolean;
  canSendBack: boolean;
  canStart: boolean;
};

const active = ["queued", "assigned", "running", "waiting"];
export const isActive = (session: Pick<WorkSession, "status">) =>
  active.includes(session.status);

const firstLine = (text: string | null | undefined) =>
  text
    ?.split("\n")
    .map((line) => line.trim())
    .find(Boolean);

export function workState<S extends WorkSession, C extends WorkChange>(
  facts: WorkFacts<S, C>,
): WorkState {
  const { conversation, change, status } = facts;
  if (facts.archived)
    return {
      label: "Archived",
      turn: "over",
      tone: "neutral",
      action: null,
      tab: "overview",
    };

  const parts = [
    ...(conversation?.sessions ?? []),
    ...(conversation?.reviews ?? []),
  ];
  const mayDecide = facts.canReview ? "you" : "others";
  const waiting =
    parts.find((s) => s.approvals.length > 0) ??
    parts.find((s) => s.status === "waiting" && !s.waitingForTasks);
  if (facts.question && !waiting?.approvals.length)
    return {
      label: `${facts.question.from} has a question`,
      turn: mayDecide,
      detail: facts.question.on
        ? `About ${facts.question.on}`
        : "It waits for the answer",
      tone: "attention",
      action: { kind: "discuss", label: "Answer" },
      tab: "overview",
    };
  if (waiting) return waitingState(waiting, facts);
  const working = conversation && isActive(conversation.latest);
  if (working) return workingState(conversation.latest, facts);

  const kept = conversation?.latest;
  if (kept?.mayPublish)
    return {
      label: "Work saved but not published",
      turn: facts.mine(kept) ? "you" : "others",
      detail: "The code host did not take the changes.",
      tone: "attention",
      action: facts.mine(kept)
        ? { kind: "publish", label: "Publish again" }
        : null,
      tab: "activity",
      sessionId: kept.id,
    };
  const reviewing = conversation?.reviews.find(isActive);
  const latest = conversation?.latest;
  // A run that ended badly is what to decide about, unless its change is
  // merged or was made by an earlier, finished run of the same work.
  const stopped =
    latest && (latest.status === "failed" || latest.status === "canceled")
      ? latest
      : undefined;
  // A merge before the latest run began says nothing about that run.
  const mergedSince =
    change?.state === "merged" &&
    (!latest || (change.mergedAt ?? "") >= latest.createdAt);
  const over = status.category === "done" || status.category === "canceled";
  if (stopped && !mergedSince && !(over && !change))
    return stoppedState(stopped, facts);

  // A task another agent started hands its result to that agent, whose pull
  // request then names this item too: one change, one review.
  if (
    latest?.startedBySessionId &&
    change?.state === "open" &&
    !parts.some((s) => s.id === change.agentSessionId)
  )
    return finishedState(latest, facts);
  if (change?.state === "open")
    return reviewing
      ? {
          label: `${facts.agentName(reviewing)} is reviewing`,
          turn: "agent",
          detail: numbered(change),
          tone: "info",
          moving: true,
          action: facts.canReview
            ? { kind: "review", label: "Review changes" }
            : null,
          tab: "changes",
          changeId: change.id,
        }
      : openState(change, facts);
  if (change?.state === "merged" && (mergedSince || over))
    return {
      label: "Merged",
      turn: "over",
      detail: `${numbered(change)} into ${change.baseBranch}`,
      tone: "merged",
      action: null,
      tab: "overview",
      changeId: change.id,
    };
  if (over)
    return {
      label: status.name,
      turn: "over",
      tone: status.category === "done" ? "success" : "neutral",
      action: null,
      tab: "overview",
    };
  if (change?.state === "closed")
    return {
      label: "Closed without merging",
      turn: "nobody",
      detail: numbered(change),
      tone: "neutral",
      action: { kind: "review", label: "See the changes" },
      tab: "overview",
      changeId: change.id,
    };
  if (latest) return finishedState(latest, facts);
  if (facts.heldBy)
    return {
      label: `${facts.heldBy} is working`,
      turn: "agent",
      detail: "Outside Lictory",
      tone: "info",
      moving: true,
      action: null,
      tab: "overview",
    };
  if (facts.specification)
    return {
      ...facts.specification,
      turn: "nobody",
      action: null,
      tab: "overview",
    };
  return {
    label: facts.agreed
      ? "Ready to build"
      : status.category === "started"
        ? status.name
        : "Not started",
    turn: "nobody",
    tone: "neutral",
    action: facts.canStart ? { kind: "start", label: "Start agent" } : null,
    tab: "overview",
  };
}

function waitingState<S extends WorkSession>(
  session: S,
  facts: WorkFacts<S>,
): WorkState {
  const ask = session.approvals[0];
  const name = (ask && askingAgent(ask.detail)) ?? facts.agentName(session);
  const place = { tab: "activity" as const, sessionId: session.id };
  if (!facts.mine(session))
    return {
      label: `${name} waits for ${firstName(facts.decider(session))}`,
      turn: "others",
      detail: ask?.title,
      tone: "attention",
      action: null,
      ...place,
    };
  if (!ask)
    return {
      label: `${name} waits for your reply`,
      turn: "you",
      tone: "attention",
      action: { kind: "answer", label: "Reply" },
      ...place,
    };
  return {
    label: asksPermission(ask.detail)
      ? `${name} asks for your approval`
      : `${name} asks you something`,
    turn: "you",
    detail: ask.title,
    tone: "attention",
    action: {
      kind: "answer",
      label: asksPermission(ask.detail) ? "Decide" : "Answer",
    },
    ...place,
  };
}

function workingState<S extends WorkSession>(
  session: S,
  facts: WorkFacts<S>,
): WorkState {
  const name = facts.agentName(session);
  const place = {
    action: facts.mine(session)
      ? { kind: "stop" as const, label: "Stop" }
      : null,
    tab: "activity" as const,
    sessionId: session.id,
  };
  if (session.status === "waiting" && session.waitingForTasks)
    return {
      ...place,
      label: "Waiting for tasks",
      turn: "agent",
      tone: "info",
    };
  const noMachine =
    session.status === "queued" &&
    !session.waitingFor &&
    session.reason !== "recovery" &&
    facts.noMachine(session);
  const wait = sessionWait(session, noMachine);
  if (wait)
    return {
      ...place,
      label: noMachine ? `No machine is online for ${name}` : wait.label,
      turn: noMachine ? (facts.mine(session) ? "you" : "others") : "agent",
      detail: wait.text,
      tone: "attention",
      action: wait.action
        ? {
            kind: "wait",
            label: wait.action,
            settings: wait.settings,
            canStop: !!place.action,
          }
        : place.action,
    };
  if (session.reason === "publish")
    return {
      ...place,
      label: "Publishing saved work",
      turn: "agent",
      tone: "info",
      moving: true,
    };
  if (session.status !== "queued")
    return {
      label:
        session.reason === "recovery" && session.saved
          ? `${name} is continuing from the last save`
          : `${name} is working`,
      turn: "agent",
      tone: "info",
      moving: true,
      ...place,
    };
  return {
    label: `${name} is about to start`,
    turn: "agent",
    tone: "info",
    moving: true,
    ...place,
  };
}

function stoppedState<S extends WorkSession>(
  session: S,
  facts: WorkFacts<S>,
): WorkState {
  const failed = session.status === "failed";
  return {
    label: failed ? `${facts.agentName(session)} failed` : "Stopped",
    // A person stopped it: nothing asks for it any more.
    turn: !failed ? "nobody" : facts.mine(session) ? "you" : "others",
    detail: failed ? firstLine(session.error) : undefined,
    tone: failed ? "danger" : "neutral",
    action: facts.mine(session)
      ? session.startedByPolicy?.claimId
        ? { kind: "queue", label: "Retry in the queue" }
        : { kind: "retry", label: "Retry" }
      : null,
    tab: "activity",
    sessionId: session.id,
  };
}

function finishedState<S extends WorkSession>(
  session: S,
  facts: WorkFacts<S>,
): WorkState {
  const name = facts.agentName(session);
  const turn = session.startedBySessionId
    ? "nobody"
    : facts.mine(session)
      ? "you"
      : "others";
  const place = { tab: "activity" as const, sessionId: session.id };
  if (facts.opening)
    return {
      label: `${name} finished`,
      turn: "agent",
      detail: "Its pull request is being opened",
      tone: "info",
      moving: true,
      action: null,
      ...place,
    };
  return {
    label: `${name} finished`,
    turn,
    detail: session.startedBySessionId
      ? "Part of another task"
      : session.agentCount > 1
        ? "No changes from the lead"
        : "It changed no code",
    tone: "success",
    action: { kind: "answer", label: "Read what it did" },
    ...place,
  };
}

function openState(change: WorkChange, facts: WorkFacts): WorkState {
  const turn = facts.canReview ? "you" : "others";
  const place = { tab: "changes" as const, changeId: change.id };
  const look = facts.canReview
    ? { kind: "review" as const, label: "Review changes" }
    : { kind: "review" as const, label: "See the changes" };
  const sendBack = (text: string) =>
    facts.canSendBack
      ? { kind: "sendBack" as const, label: "Send back", text }
      : look;
  if (facts.merging)
    return {
      label: "Merging",
      turn: "agent",
      detail: `${numbered(change)} into ${change.baseBranch}`,
      tone: "info",
      moving: true,
      action: null,
      ...place,
    };
  if (change.mergeable === false)
    return {
      label: `Conflicts with ${change.baseBranch}`,
      turn,
      tone: "danger",
      action: sendBack(
        `It conflicts with ${change.baseBranch}. Bring your branch up to date and resolve the conflicts.`,
      ),
      ...place,
    };
  if (change.checks.state === "failure") {
    const failing = change.checks.runs
      .filter((run) => run.state === "failure")
      .map((run) => run.name);
    const names = failing.slice(0, 3).join(", ");
    return {
      label: "Checks failed",
      turn,
      detail:
        failing.length > 3 ? `${names} and ${failing.length - 3} more` : names,
      tone: "danger",
      action: sendBack(
        names
          ? `These checks fail: ${failing.join(", ")}. Fix what they report.`
          : "The checks fail. Fix what they report.",
      ),
      ...place,
    };
  }
  const decision = reviewState(change);
  if (decision === "changes_requested") {
    const asked = change.reviews.find(
      (r) => r.headSha === change.headSha && r.decision === "request_changes",
    );
    return {
      label: "Changes requested",
      turn,
      detail: firstLine(asked?.body),
      tone: "attention",
      action: sendBack(
        asked?.body
          ? `The review asks for this:\n\n${asked.body}`
          : "Address the requested changes.",
      ),
      ...place,
    };
  }
  if (change.draft)
    return {
      label: "Draft, not ready for review",
      turn,
      tone: "neutral",
      action: { kind: "review", label: "See the changes" },
      ...place,
    };
  if (change.checks.state === "pending")
    return {
      label: "Checks are running",
      turn: "agent",
      tone: "info",
      moving: true,
      action: look,
      ...place,
    };
  const noChecks = change.checks.state === "none" ? "No checks ran" : undefined;
  if (facts.autopilot)
    return {
      label: "Waiting for Autopilot",
      turn: "agent",
      detail: noChecks ?? "It merges once its rules are met",
      tone: "info",
      action: look,
      ...place,
    };
  if (decision === "approved")
    return {
      label: "Approved, ready to merge",
      turn,
      detail: noChecks,
      tone: noChecks ? "attention" : "success",
      action: facts.canReview ? { kind: "merge", label: "Merge" } : null,
      ...place,
    };
  return {
    label: facts.canReview ? "Ready for your review" : "Ready for review",
    turn,
    detail: noChecks,
    tone: "attention",
    action: look,
    ...place,
  };
}
