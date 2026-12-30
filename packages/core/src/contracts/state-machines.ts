// Declared state machines (docs/internals/state-machines.md).
//
// A status that people move is declared here once: its states, the steps
// between them and why a step is refused. The server's commands refuse from
// this table (`requireStep`), the browser offers only what it allows, and the
// descriptions agents read are generated from it. A rule written anywhere
// else is a copy that will drift.
//
// This module knows states, not people: who may take a step stays with the
// capability checks of the command that performs it.

import { msg, tr, type Message } from "@lictory/core/i18n/text";

type Step<S extends string> = {
  // What the step does, as the start of a sentence: "Merge", "Mark ready".
  does: string;
  from: readonly S[];
  // The state afterwards: several when the caller chooses one, none when the
  // state stays as it is.
  to?: S | readonly S[];
  // Asking for the state the entity is already in is accepted and changes
  // nothing.
  idempotent?: true;
  // The server takes this step as a consequence of other facts. Nobody can
  // ask for it, so it is never offered.
  automatic?: true;
  // The refusal from a state outside `from`, in the words the person reads.
  refused: Message | ((state: S) => string);
};

export type StateMachine<S extends string, A extends string> = {
  // The entity as people call it: "pull request", "suggestion".
  name: string;
  // Every state and what it means.
  states: Readonly<Record<S, string>>;
  // States read from other columns (a deletion time) instead of the status.
  derived: readonly S[];
  steps: Readonly<Record<A, Step<S>>>;
  // The step can be taken from this state.
  allows(state: S, step: A): boolean;
  // Why the step is refused from this state; undefined when it is allowed.
  refusal(state: S, step: A): string | undefined;
  // The states the step can lead to (empty when it does not move).
  targets(step: A): readonly S[];
  // The steps a person can ask for from this state.
  available(state: S): A[];
  // States no step leaves.
  final: readonly S[];
  // One sentence per step, for the descriptions agents and people read.
  rule(...steps: A[]): string;
};
export type StateOf<M> = M extends StateMachine<infer S, string> ? S : never;

const words = (state: string) => state.replaceAll("_", " ");
const list = (states: readonly string[]) => {
  const named = states.map(words);
  return named.length < 2
    ? (named[0] ?? "")
    : `${named.slice(0, -1).join(", ")} or ${named.at(-1)}`;
};

export function stateMachine<S extends string, A extends string>(definition: {
  name: string;
  states: Record<S, string>;
  derived?: readonly S[];
  steps: Record<A, Step<S>>;
}): StateMachine<S, A> {
  const { name, states, steps } = definition;
  const targets = (step: A): readonly S[] => {
    const to = steps[step].to;
    return to === undefined ? [] : typeof to === "string" ? [to] : to;
  };
  const allows = (state: S, step: A) => steps[step].from.includes(state);
  const moving = (Object.keys(steps) as A[]).filter((step) =>
    targets(step).some((to) => steps[step].from.some((from) => from !== to)),
  );
  return {
    name,
    states,
    derived: definition.derived ?? [],
    steps,
    allows,
    targets,
    refusal(state, step) {
      const { idempotent, refused } = steps[step];
      if (allows(state, step)) return undefined;
      if (idempotent && targets(step).includes(state)) return undefined;
      return typeof refused === "function" ? refused(state) : tr(refused);
    },
    available: (state) =>
      (Object.keys(steps) as A[]).filter(
        (step) => !steps[step].automatic && allows(state, step),
      ),
    final: (Object.keys(states) as S[]).filter(
      (state) => !moving.some((step) => steps[step].from.includes(state)),
    ),
    rule: (...chosen) => {
      const outcome = (step: A) => {
        const to = targets(step);
        return to.length ? ` (it becomes ${list(to)})` : "";
      };
      // Steps allowed from the same states share one sentence.
      const groups = new Map<string, A[]>();
      for (const step of chosen) {
        const from = list(steps[step].from);
        groups.set(from, [...(groups.get(from) ?? []), step]);
      }
      return [...groups]
        .map(([from, group]) =>
          group.length === 1
            ? `${steps[group[0]!].does} while the ${name} is ${from}${outcome(group[0]!)}.`
            : `While the ${name} is ${from}: ${group
                .map(
                  (step) =>
                    `${steps[step].does.charAt(0).toLowerCase()}${steps[step].does.slice(1)}${outcome(step)}`,
                )
                .join("; ")}.`,
        )
        .join(" ");
    },
  };
}

// ------------------------------------------------------- specifications

// A proposal to merge a specification branch into another line. Closing an
// unapplied one removes it from the item; an applied one stays as the record
// of who approved which result.
export const specificationPullRequest = stateMachine({
  name: "pull request",
  states: {
    draft: "Being prepared; reviewers are not asked to decide yet.",
    open: "Ready for review and, once its requirements are met, for merging.",
    merged: "Its result is part of the target line.",
    closed:
      "Removed from the item, before it applied, by its author or a specification editor.",
  },
  derived: ["closed"],
  steps: {
    markDraft: {
      does: "Mark as draft",
      from: ["open"],
      to: "draft",
      idempotent: true,
      refused: msg("An applied change cannot become a draft review."),
    },
    markReady: {
      does: "Mark ready for review",
      from: ["draft"],
      to: "open",
      idempotent: true,
      refused: msg("An applied change cannot be marked ready for review."),
    },
    requestReview: {
      does: "Request a review",
      from: ["draft", "open"],
      refused: msg("This change is already applied."),
    },
    requestAction: {
      does: "Ask Lictory Intelligence for a review",
      from: ["draft", "open"],
      refused: msg("This change is not open for review."),
    },
    discuss: {
      does: "Start a discussion",
      from: ["draft", "open"],
      refused: msg("This review is unavailable for discussion."),
    },
    review: {
      does: "Approve, request changes or revoke a decision",
      from: ["open"],
      refused: (state) =>
        state === "draft"
          ? tr("This review is a draft. Mark it ready for review first.")
          : tr("This change is already applied."),
    },
    merge: {
      does: "Merge",
      from: ["open"],
      to: "merged",
      refused: msg("Only a change open for review can be applied."),
    },
    close: {
      does: "Close",
      from: ["draft", "open"],
      to: "closed",
      refused: (state) =>
        state === "merged"
          ? tr("This review is applied, so it stays on the item.")
          : tr("This proposed change or its review is unavailable."),
    },
  },
});

// Proposed replacement text for a small change to main: its assigned
// reviewer accepts (approves, then merges) or someone rejects (closes) it.
export const suggestion = stateMachine({
  name: "suggestion",
  states: {
    draft: "Private to its author.",
    open: "Open for review by its assigned reviewers.",
    merged: "Applied to the specification as a new revision.",
    closed: "Set aside without being applied; it can be reopened.",
  },
  steps: {
    returnToDraft: {
      does: "Return to draft",
      from: ["open", "closed"],
      to: "draft",
      idempotent: true,
      refused: msg("A merged suggestion cannot change state."),
    },
    openForReview: {
      does: "Open for review",
      from: ["draft", "closed"],
      to: "open",
      idempotent: true,
      refused: msg("A merged suggestion cannot change state."),
    },
    close: {
      does: "Close",
      from: ["draft", "open"],
      to: "closed",
      idempotent: true,
      refused: msg("A merged suggestion cannot change state."),
    },
    update: {
      does: "Change the proposed text, title or rationale",
      from: ["draft", "open"],
      refused: (state) =>
        state === "merged"
          ? tr("This suggestion was merged; open a new one.")
          : tr("This suggestion was closed; open a new one."),
    },
    setReviewer: {
      does: "Assign or unassign a reviewer",
      from: ["draft", "open"],
      refused: (state) =>
        state === "merged"
          ? tr("This suggestion was merged.")
          : tr("This suggestion was closed."),
    },
    discuss: {
      does: "Start a discussion",
      from: ["draft", "open"],
      refused: msg("This suggestion is no longer open for discussion."),
    },
    review: {
      does: "Approve, request changes or revoke a decision",
      from: ["open"],
      refused: msg("This suggestion is not open for review."),
    },
    merge: {
      does: "Merge",
      from: ["open"],
      to: "merged",
      refused: msg("Only an open suggestion can be merged."),
    },
  },
});

// A request for a discipline (or one of its members) to evaluate a revision.
// The approval itself is a separate record that names the revision.
export const review = stateMachine({
  name: "review",
  states: {
    requested: "Waiting for the reviewer's decision.",
    in_progress: "Reserved: nothing sets it. Read it as requested.",
    changes_requested: "The reviewer asked for changes to this revision.",
    completed: "The reviewer approved this revision.",
    cancelled: "Withdrawn by someone who can request reviews.",
  },
  steps: {
    approve: {
      does: "Approve",
      from: ["requested", "in_progress", "changes_requested", "completed"],
      to: "completed",
      refused: msg("This review was cancelled."),
    },
    requestChanges: {
      does: "Request changes",
      from: ["requested", "in_progress", "changes_requested", "completed"],
      to: "changes_requested",
      refused: msg("This review was cancelled."),
    },
    revoke: {
      does: "Revoke a decision",
      from: ["requested", "in_progress", "changes_requested", "completed"],
      to: "requested",
      refused: msg("This review was cancelled."),
    },
    cancel: {
      does: "Cancel",
      from: ["requested", "in_progress", "changes_requested", "completed"],
      to: "cancelled",
      refused: msg("This review is not active."),
    },
  },
});

// The refinement states a person can choose. `ready` is never chosen: it
// follows from readiness evidence (the lictory-product skill, "Readiness is evidence").
export const chosenRefinementStates = [
  "draft",
  "refinement",
  "in_review",
] as const;

// Where a specification stands in refinement. Separate from delivery status.
export const refinement = stateMachine({
  name: "specification",
  states: {
    draft: "A proposal that has not started refinement.",
    refinement: "Being clarified.",
    in_review: "Its current revision is being reviewed.",
    ready: "Every readiness check passes for the current revision.",
  },
  steps: {
    move: {
      does: "Move between draft, refinement and in review",
      from: chosenRefinementStates,
      to: chosenRefinementStates,
      refused: msg(
        "This item passes its readiness checks, so it stays ready. Change the specification or the checks first.",
      ),
    },
    reviewRequested: {
      does: "Enter review when the first review is requested",
      from: ["draft", "refinement"],
      to: "in_review",
      automatic: true,
      refused: msg("Requesting a review does not change this state."),
    },
    becomeReady: {
      does: "Become ready when every readiness check passes",
      from: chosenRefinementStates,
      to: "ready",
      automatic: true,
      refused: msg("This item is already ready."),
    },
    loseReadiness: {
      does: "Return to review when a readiness check stops passing",
      from: ["ready"],
      to: "in_review",
      automatic: true,
      refused: msg("This item is not ready."),
    },
  },
});

// ------------------------------------------------------------- delivery

// A sprint (started and completed by hand) or a cycle (the schedule takes
// the same steps). A completed iteration is history.
export const iteration = stateMachine({
  name: "iteration",
  states: {
    planned: "Not started; work can be planned into it.",
    active: "Underway. One sprint per project is active at a time.",
    completed: "Finished; its report is frozen.",
  },
  steps: {
    plan: {
      does: "Plan work into it",
      from: ["planned", "active"],
      refused: msg(
        "That sprint is completed. Choose an active or planned one.",
      ),
    },
    start: {
      does: "Start",
      from: ["planned"],
      to: "active",
      refused: msg("Only a planned sprint can be started."),
    },
    complete: {
      does: "Complete",
      from: ["active"],
      to: "completed",
      refused: msg("Only the active sprint can be completed."),
    },
  },
});

// --------------------------------------------------------------- claims

// A lease by an agent session on one native delivery item
// (docs/internals/claims.md). The lease is renewed while the agent works;
// a question to people pauses it. Released and completed claims are history.
export const claim = stateMachine({
  name: "claim",
  states: {
    starting:
      "Reserved by the dispatcher while a session is being started for it.",
    active: "An agent session is working on the item and renews its lease.",
    waiting:
      "The agent asked people a question; the claim holds the item until it is resolved.",
    released: "Given back without completing the item. History.",
    completed: "The item reached Done through its Definition of Done.",
  },
  steps: {
    activate: {
      does: "Start working once the session runs",
      from: ["starting"],
      to: "active",
      automatic: true,
      refused: msg("This claim is not waiting for its session to start."),
    },
    renew: {
      does: "Renew the lease",
      from: ["starting", "active", "waiting"],
      refused: (state) =>
        state === "completed"
          ? tr(
              "This claim is completed. Claim the item again if it is still claimable.",
            )
          : tr(
              "This claim is released. Claim the item again if it is still claimable.",
            ),
    },
    report: {
      does: "Report progress",
      from: ["active", "waiting"],
      refused: (state) =>
        state === "starting"
          ? tr("This claim's session has not started yet.")
          : state === "completed"
            ? tr("This claim is completed; report progress on a live claim.")
            : tr("This claim is released; report progress on a live claim."),
    },
    ask: {
      does: "Ask people a question",
      from: ["active", "waiting"],
      to: "waiting",
      refused: (state) =>
        state === "starting"
          ? tr("This claim's session has not started yet.")
          : state === "completed"
            ? tr("This claim is completed; only a live claim can ask.")
            : tr("This claim is released; only a live claim can ask."),
    },
    resume: {
      does: "Resume when every question is resolved",
      from: ["waiting"],
      to: "active",
      automatic: true,
      refused: msg("This claim is not waiting on a question."),
    },
    release: {
      does: "Release",
      from: ["starting", "active", "waiting"],
      to: "released",
      refused: (state) =>
        state === "completed"
          ? tr("This claim is already completed.")
          : tr("This claim is already released."),
    },
    expire: {
      does: "Expire when its lease runs out",
      from: ["starting", "active"],
      to: "released",
      automatic: true,
      refused: msg("A waiting or ended claim does not expire."),
    },
    complete: {
      does: "Complete when the item passes its Definition of Done",
      from: ["starting", "active", "waiting"],
      to: "completed",
      automatic: true,
      refused: (state) =>
        state === "completed"
          ? tr("This claim is already completed.")
          : tr("This claim is already released."),
    },
  },
});

// --------------------------------------------------------------- spaces

// A proposal to merge one line of a page into another. Closing keeps the
// row, its reviews and its discussions, and resolves the open ones.
export const pagePullRequest = stateMachine({
  name: "page pull request",
  states: {
    draft: "Being prepared; reviewers are not asked to decide yet.",
    open: "Ready for review and, once nothing blocks it, for merging.",
    merged: "Its result is part of the target line. Merged is history.",
    closed: "Closed without merging; its reviews and discussions are kept.",
  },
  derived: ["closed"],
  steps: {
    markDraft: {
      does: "Mark as draft",
      from: ["open"],
      to: "draft",
      idempotent: true,
      refused: msg("This pull request is merged."),
    },
    markReady: {
      does: "Mark ready for review",
      from: ["draft"],
      to: "open",
      idempotent: true,
      refused: msg("This pull request is merged."),
    },
    edit: {
      does: "Change the title or description",
      from: ["draft", "open"],
      refused: msg("This pull request is merged."),
    },
    requestReview: {
      does: "Request or withdraw a review request",
      from: ["draft", "open"],
      refused: msg("This pull request is merged."),
    },
    discuss: {
      does: "Start a discussion",
      from: ["draft", "open"],
      refused: (state) =>
        state === "merged"
          ? tr("This pull request is merged. Comment on the page instead.")
          : tr("This pull request is unavailable on this page."),
    },
    review: {
      does: "Approve, request changes or revoke a decision",
      from: ["open"],
      refused: (state) =>
        state === "draft"
          ? tr("This pull request is a draft. Mark it ready for review first.")
          : tr("This pull request is merged."),
    },
    merge: {
      does: "Merge",
      from: ["open"],
      to: "merged",
      refused: (state) =>
        state === "draft"
          ? tr("This pull request is a draft. Mark it ready for review first.")
          : tr("This pull request is already merged."),
    },
    close: {
      does: "Close",
      from: ["draft", "open"],
      to: "closed",
      refused: msg("A merged pull request is history and cannot be deleted."),
    },
  },
});

// -------------------------------------------------------------- factory

// One run of an agent on one task (docs/internals/factory.md). Runners take
// the automatic steps under their lease; people steer, cancel and retry.
// `waiting` means the agent asked a person something: it keeps its lease but
// does not count against the runner's session slots.
export const agentSession = stateMachine({
  name: "agent session",
  states: {
    queued: "Waiting for a machine that may run its agent.",
    assigned: "Claimed by a machine, which is preparing the workspace.",
    running: "The agent is working.",
    waiting:
      "The agent waits on a person: a decision it asked for, or the next message.",
    completed: "The agent finished; its result is a claim, not proof.",
    failed:
      "Stopped by an error, after its machine was lost too often, or after working longer than its agent allows.",
    canceled: "Stopped by a person.",
  },
  steps: {
    assign: {
      does: "Be claimed by a machine",
      from: ["queued"],
      to: "assigned",
      automatic: true,
      refused: msg("This session is not waiting for a machine."),
    },
    start: {
      does: "Start working",
      from: ["assigned"],
      to: "running",
      idempotent: true,
      automatic: true,
      refused: msg("This session is not assigned to a machine."),
    },
    wait: {
      does: "Wait for a person's decision or next message",
      from: ["running"],
      to: "waiting",
      idempotent: true,
      automatic: true,
      refused: msg("Only a running session can wait on a person."),
    },
    resume: {
      does: "Work again once the person answered",
      from: ["waiting"],
      to: "running",
      idempotent: true,
      automatic: true,
      refused: msg("This session is not waiting."),
    },
    finish: {
      does: "Report its result",
      from: ["assigned", "running", "waiting"],
      to: ["completed", "failed"],
      automatic: true,
      refused: msg("This session is no longer active."),
    },
    requeue: {
      does: "Return to the queue when its machine is lost",
      from: ["assigned", "running", "waiting"],
      to: ["queued", "failed"],
      automatic: true,
      refused: msg("This session is not held by a machine."),
    },
    // Only for a machine that came back with the work nobody took over.
    readopt: {
      does: "Go on where its machine came back",
      from: ["queued", "waiting"],
      to: ["assigned", "running", "waiting"],
      automatic: true,
      refused: msg("Another machine has this session, or it is over."),
    },
    overrun: {
      does: "Fail after working longer than its agent allows",
      from: ["assigned", "running"],
      to: "failed",
      automatic: true,
      refused: msg("Only a working session can run over its limit."),
    },
    sendMessage: {
      does: "Send a message to the agent",
      from: ["queued", "assigned", "running", "waiting"],
      refused: (state) =>
        state === "completed"
          ? tr("This session is completed. Continue it in a new session.")
          : state === "failed"
            ? tr("This session is failed. Retry it or start a new session.")
            : tr("This session is canceled. Retry it or start a new session."),
    },
    interruptMember: {
      does: "Stop one active thread in a live session",
      from: ["running", "waiting"],
      refused: msg("Only a live session has an agent to stop."),
    },
    interrupt: {
      does: "Stop the agent's current turn; it waits for the next message",
      // A waiting agent has no turn to stop: it already waits on a person.
      from: ["running"],
      refused: (state) =>
        state === "queued" || state === "assigned"
          ? tr("The agent has not started yet. Cancel the session instead.")
          : state === "waiting"
            ? tr(
                "The agent is not working: it already waits on a person's answer or next message. Reply, answer its request, or cancel the session.",
              )
            : state === "completed"
              ? tr("This session is completed.")
              : state === "failed"
                ? tr("This session is failed.")
                : tr("This session is canceled."),
    },
    answerApproval: {
      does: "Approve or deny what the agent asked for",
      from: ["queued", "running", "waiting"],
      refused: (state) =>
        state === "assigned"
          ? tr("This session is assigned; nothing is waiting for an answer.")
          : state === "completed"
            ? tr("This session is completed; nothing is waiting for an answer.")
            : state === "failed"
              ? tr("This session is failed; nothing is waiting for an answer.")
              : tr(
                  "This session is canceled; nothing is waiting for an answer.",
                ),
    },
    cancel: {
      does: "Cancel",
      from: ["queued", "assigned", "running", "waiting"],
      to: "canceled",
      idempotent: true,
      refused: (state) =>
        state === "completed"
          ? tr("This session is already completed.")
          : tr("This session is already failed."),
    },
    retry: {
      does: "Retry from the task, with the messages sent before",
      from: ["failed", "canceled"],
      to: "queued",
      refused: (state) =>
        state === "completed"
          ? tr(
              "A completed session is history. Continue it in a new session instead.",
            )
          : tr("Only a failed or canceled session can be retried."),
    },
    publish: {
      does: "Publish the saved work again",
      from: ["completed"],
      to: "queued",
      refused: msg(
        "Only work that is done and that the code host does not have can be published again. Retry a session that failed.",
      ),
    },
    // The parent stays as it is: a new session, on its branch, carries on.
    continue: {
      does: "Continue in a new session on the same branch",
      from: ["completed"],
      refused: (state) =>
        state === "failed" || state === "canceled"
          ? tr("Only a completed session can be continued. Retry this one.")
          : tr(
              "Only a completed session can be continued. Message it while it is active.",
            ),
    },
  },
});

// What an administrator has a machine of the Factory do. Revoking it ends its
// credential and is not a state.
export const machine = stateMachine({
  name: "machine",
  states: {
    active: "Takes sessions.",
    draining: "Finishes what it has and takes nothing new.",
    quarantined: "Lost what it had. Nothing it sends counts.",
  },
  steps: {
    drain: {
      does: "Drain",
      from: ["active"],
      to: "draining",
      idempotent: true,
      refused: msg(
        "This machine is out of service. Put it back in service first.",
      ),
    },
    resume: {
      does: "Put back in service",
      from: ["draining", "quarantined"],
      to: "active",
      idempotent: true,
      refused: msg("This machine is in service."),
    },
    quarantine: {
      does: "Take out of service at once",
      from: ["active", "draining"],
      to: "quarantined",
      idempotent: true,
      refused: msg("This machine is out of service."),
    },
  },
});

// Something an agent session asked a person. Answering it is a decision. A
// request that names its action (a tool and its input) is a permission, which
// a person approves or denies; one that names none is a question, which a
// person answers in words or denies: a title is never approved.
export const agentApproval = stateMachine({
  name: "approval request",
  states: {
    pending: "Waiting for the requester or the agent's owner.",
    approved: "Approved by a person.",
    denied: "Denied by a person.",
    answered: "Answered in words by a person (a question, not a permission).",
    expired: "The session ended or the machine closed the request.",
  },
  steps: {
    answer: {
      does: "Approve, deny or answer in words",
      from: ["pending"],
      to: ["approved", "denied", "answered"],
      refused: (state) =>
        state === "approved"
          ? tr("This request was already approved.")
          : state === "denied"
            ? tr("This request was already denied.")
            : state === "answered"
              ? tr("This request was already answered.")
              : tr("This request was already expired."),
    },
    expire: {
      does: "Expire when its session ends or the machine closes the request",
      from: ["pending"],
      to: "expired",
      automatic: true,
      refused: msg("This request was already answered."),
    },
    reopen: {
      does: "Ask again when the answer did not reach the agent",
      from: ["approved", "denied", "answered"],
      to: "pending",
      automatic: true,
      refused: msg("Nobody answered this request."),
    },
  },
});

// Where a person's agent events are delivered (docs/internals/agent-events.md):
// a webhook a person registered, or an MCP Events subscription an MCP client
// created. People pause and resume; the delivery worker suspends after
// sustained failure and expires MCP subscriptions whose lease passed.
export const agentEventSubscription = stateMachine({
  name: "event subscription",
  states: {
    active: "Events are delivered as they happen.",
    paused: "Turned off by its person; events wait after its cursor.",
    suspended:
      "Stopped after repeated delivery failures; resume it once the receiver works again.",
    expired:
      "The MCP client did not renew it in time; subscribing again recreates it.",
  },
  steps: {
    pause: {
      does: "Pause delivery",
      from: ["active", "suspended"],
      to: "paused",
      idempotent: true,
      refused: msg("This subscription is expired."),
    },
    resume: {
      does: "Resume delivery",
      from: ["paused", "suspended"],
      to: "active",
      idempotent: true,
      refused: msg(
        "This subscription expired; its agent subscribes again to recreate it.",
      ),
    },
    suspend: {
      does: "Stop after repeated delivery failures",
      from: ["active"],
      to: "suspended",
      automatic: true,
      refused: msg("Only an active subscription is suspended."),
    },
    expire: {
      does: "Expire when its lease passed",
      from: ["active", "paused", "suspended"],
      to: "expired",
      automatic: true,
      refused: msg("This subscription already expired."),
    },
    renew: {
      does: "Renew from its MCP client",
      from: ["active", "paused", "suspended", "expired"],
      to: ["active", "paused"],
      automatic: true,
      refused: msg("This subscription cannot be renewed."),
    },
  },
});

// A standing task an agent performs without being asked
// (docs/internals/agents-at-work.md#responsibilities). Its owner pauses and
// resumes it, removes and restores it; pausing never cancels sessions in
// flight. Removal is recorded as an archive time beside the state.
export const responsibility = stateMachine({
  name: "responsibility",
  states: {
    active: "Runs on its trigger.",
    paused: "Kept, but runs only when its owner runs it by hand.",
    archived: "Removed; its history stays and its owner can restore it.",
  },
  derived: ["archived"],
  steps: {
    pause: {
      does: "Pause",
      from: ["active"],
      to: "paused",
      idempotent: true,
      refused: msg("Restore this responsibility before pausing it."),
    },
    resume: {
      does: "Resume",
      from: ["paused"],
      to: "active",
      idempotent: true,
      refused: msg("Restore this responsibility before resuming it."),
    },
    edit: {
      does: "Change what it does or when",
      from: ["active", "paused"],
      refused: msg("Restore this responsibility before changing it."),
    },
    run: {
      does: "Run it now",
      from: ["active", "paused"],
      refused: msg("Restore this responsibility before running it."),
    },
    archive: {
      does: "Remove",
      from: ["active", "paused"],
      to: "archived",
      idempotent: true,
      refused: msg("This responsibility is already removed."),
    },
    // A restored responsibility comes back paused: its owner resumes it
    // when it should run again.
    restore: {
      does: "Restore",
      from: ["archived"],
      to: "paused",
      idempotent: true,
      refused: msg("This responsibility was not removed."),
    },
  },
});

export const responsibilityState = (row: {
  state: "active" | "paused";
  archivedAt?: unknown;
}) => (row.archivedAt ? "archived" : row.state);

// The state of a pull request row: closing is recorded as a deletion time
// beside the stored status.
export function pullRequestState<S extends string>(row: {
  status: S;
  deletedAt?: unknown;
}): S | "closed" {
  return row.deletedAt ? "closed" : row.status;
}

// A pull request that can still change: neither merged nor closed.
export const pullRequestIsActive = (row: {
  status: string;
  deletedAt?: unknown;
}) => !row.deletedAt && row.status !== "merged";

// ------------------------------------------------------------------ code

// A pull request on a code host (docs/internals/code-hosts.md). The host
// owns its state; these are the steps Lictory sends to the host for a
// person or the autonomy policy, refused here before anything is queued.
// A merge also needs its evidence (code/merge-rules.ts).
export const codePullRequest = stateMachine({
  name: "code pull request",
  states: {
    open: "Open on the code host; it can be reviewed, merged or closed.",
    closed: "Closed on the code host without merging; it can be reopened.",
    merged: "Merged on the code host.",
  },
  steps: {
    merge: {
      does: "Merge",
      from: ["open"],
      to: "merged",
      idempotent: true,
      refused: (state) =>
        state === "closed"
          ? tr(
              "This pull request is closed. Reopen it on the code host or from Lictory before merging.",
            )
          : tr("This pull request is already merged."),
    },
    close: {
      does: "Close",
      from: ["open"],
      to: "closed",
      idempotent: true,
      refused: msg(
        "This pull request is merged; a merged pull request cannot be closed.",
      ),
    },
    reopen: {
      does: "Reopen",
      from: ["closed"],
      to: "open",
      idempotent: true,
      refused: msg(
        "This pull request is merged; a merged pull request cannot be reopened.",
      ),
    },
    comment: {
      does: "Comment on",
      from: ["open", "closed", "merged"],
      refused: msg("This pull request cannot take comments."),
    },
    requestReview: {
      does: "Request a review of",
      from: ["open"],
      refused: (state) =>
        state === "merged"
          ? tr(
              "This pull request is merged; reviews can only be requested on an open pull request.",
            )
          : tr(
              "This pull request is closed; reviews can only be requested on an open pull request.",
            ),
    },
    review: {
      does: "Review",
      from: ["open"],
      refused: (state) =>
        state === "merged"
          ? tr(
              "This pull request is merged; only an open pull request can be reviewed.",
            )
          : tr(
              "This pull request is closed; only an open pull request can be reviewed.",
            ),
    },
  },
});

// One write Lictory sends to a code host (create a branch, open, comment
// on or merge a pull request). The worker sends queued writes; a failed
// write stays visible with its error until a person retries or cancels it.
export const codeWrite = stateMachine({
  name: "code host write",
  states: {
    queued: "Waiting for the worker to send it to the code host.",
    sending: "Being sent to the code host.",
    succeeded: "The code host accepted it.",
    failed:
      "The code host refused it or could not be reached; it can be retried.",
    canceled: "Canceled before it succeeded.",
  },
  steps: {
    send: {
      does: "Send",
      from: ["queued"],
      to: "sending",
      automatic: true,
      refused: msg("Only a queued write is sent."),
    },
    settle: {
      does: "Record the answer of",
      from: ["sending"],
      to: ["succeeded", "failed", "queued"],
      automatic: true,
      refused: msg("Only a write being sent is settled."),
    },
    retry: {
      does: "Retry",
      from: ["failed"],
      to: "queued",
      refused: (state) =>
        state === "succeeded"
          ? tr("This write already succeeded.")
          : state === "canceled"
            ? tr("This write was canceled. Ask for the change again instead.")
            : tr("This write is still waiting to be sent."),
    },
    cancel: {
      does: "Cancel",
      from: ["queued", "failed"],
      to: "canceled",
      idempotent: true,
      refused: (state) =>
        state === "sending"
          ? tr("This write is being sent right now. Wait for its result.")
          : tr("This write already succeeded."),
    },
  },
});

// ----------------------------------------------- every stored status

// How a stored status moves when no table above declares it. Each kind has
// one owner, named so the rule is found without searching:
// - `toggle`: two states, both directions always allowed.
// - `free`: a label people set to any value; rules would be a workflow
//   builder, which Lictory does not have.
// - `consequence`: written only as the result of another command or fact.
// - `job`: background work claimed and settled under a lease by one module.
// - `external`: written by a library; Lictory only reads it.
export type StatusOwner = {
  moves: "toggle" | "free" | "consequence" | "job" | "external";
  owner: string;
};

type AnyStateMachine = StateMachine<string, string>;
const declared = (machine: unknown) => machine as AnyStateMachine;

// Every database column that holds a status or state, by enum name or
// `table.column` for text columns, and what decides how it moves.
// `state-machines.test.ts` reads the schema and fails when a column is
// missing here or a declared machine and its enum disagree.
export const statusColumns: Record<string, AnyStateMachine | StatusOwner> = {
  refinement_state: declared(refinement),
  review_status: declared(review),
  suggestion_status: declared(suggestion),
  iteration_state: declared(iteration),
  page_pull_request_status: declared(pagePullRequest),
  "specification_pull_request.status": declared(specificationPullRequest),
  claim_state: declared(claim),
  thread_status: {
    moves: "toggle",
    owner: "updateThread in domain/service.ts",
  },
  page_thread_status: {
    moves: "toggle",
    owner: "resolvePageThread and reopenPageThread in spaces/discussions.ts",
  },
  milestone_status: {
    moves: "free",
    owner: "updateMilestone in domain/service.ts",
  },
  approval_status: {
    moves: "consequence",
    owner:
      "decideReview and new revisions in domain/service.ts; merges in domain/branches.ts",
  },
  ai_run_status: {
    moves: "job",
    owner: "claim and finish in ai/runner.ts; requests in domain/ai.ts",
  },
  notification_email_status: {
    moves: "job",
    owner: "claim and settle in notifications/email.ts",
  },
  "organization_export.status": {
    moves: "job",
    owner: "claim and settle in export/service.ts",
  },
  "organization_deletion.status": {
    moves: "job",
    owner:
      "schedule, cancel, claim and settle in domain/organization-deletion.ts",
  },
  "intelligence_chat_run.status": {
    moves: "job",
    owner: "intelligence/chat/runs.ts",
  },
  agent_session_status: declared(agentSession),
  "session_attempt.state": {
    moves: "job",
    owner:
      "claimed, reported and ended in factory/machines, fenced by its lease",
  },
  "runner.state": declared(machine),
  "machine_sign_in.state": {
    moves: "consequence",
    owner: "what a machine reports of its sign-ins, in gateway/sign-ins.ts",
  },
  agent_approval_status: declared(agentApproval),
  slack_installation_status: {
    moves: "consequence",
    owner:
      "saving the app, the OAuth install, disconnecting and Slack's authentication errors and uninstall events in channels/slack/installation.ts",
  },
  agent_event_subscription_status: declared(agentEventSubscription),
  agent_responsibility_state: declared(responsibility),
  agent_responsibility_firing_status: {
    moves: "job",
    owner: "record and start firings in factory/responsibilities.ts",
  },
  "invitation.status": {
    moves: "external",
    owner: "Better Auth's organization plugin",
  },
  code_pull_request_state: declared(codePullRequest),
  code_write_status: declared(codeWrite),
  code_connection_status: {
    moves: "consequence",
    owner: "connecting and code host authentication errors in code/service.ts",
  },
  code_issue_state: {
    moves: "consequence",
    owner: "mirrored from the code host by code/ingest.ts",
  },
  code_checks_state: {
    moves: "consequence",
    owner: "mirrored from the code host by code/ingest.ts",
  },
  code_webhook_status: {
    moves: "job",
    owner: "the webhook processor in code/ingest.ts",
  },
};
