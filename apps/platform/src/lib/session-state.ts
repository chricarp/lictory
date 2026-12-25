import { agentSession } from "@lictory/core/contracts/state-machines";
import type { ClaimEntity } from "@lictory/core/claims/contracts";
import type {
  SessionEntity,
  SessionStatus,
} from "@lictory/core/factory/entities";
import type { StatusTone } from "@lictory/ui/status-chip";

// One vocabulary for where an agent's work stands, shared by every surface
// that shows a session or a claim: Home, Agents, channel session cards, the
// project's agent queue, the item's claim panel and the board's claim
// badge. A session and the claim it works for are one state, never two:
// a claim whose session waits on a person waits on that person.

export type { StatusTone };

// A glyph for the state, mapped to an icon by the chip that draws it.
export type StateGlyph =
  | "queued"
  | "starting"
  | "running"
  | "waiting"
  | "completed"
  // Completed, but what it changed was discarded (no repository).
  | "unkept"
  | "failed"
  | "canceled";

export type SessionState = {
  // What the state is called where it is shown: "Waiting on Ada".
  label: string;
  tone: StatusTone;
  glyph: StateGlyph;
  // The declared meaning, for a tooltip.
  meaning: string;
  // Still moving: queued, starting, running or waiting.
  active: boolean;
  // A person has to act (answer, approve, resolve a discussion).
  needsPerson: boolean;
};

export const statusLabels: Record<SessionStatus, string> = {
  queued: "Queued",
  assigned: "Starting",
  running: "Running",
  waiting: "Waiting on a person",
  completed: "Completed",
  failed: "Failed",
  canceled: "Canceled",
};

export const sessionTone: Record<SessionStatus, StatusTone> = {
  queued: "neutral",
  assigned: "info",
  running: "info",
  waiting: "attention",
  completed: "success",
  failed: "danger",
  canceled: "neutral",
};

// The same tones in the older `Badge` names, for badges not yet replaced by
// `StatusChip`.
export const statusTone: Record<
  SessionStatus,
  "neutral" | "good" | "warning" | "danger" | "info"
> = {
  queued: "neutral",
  assigned: "info",
  running: "info",
  waiting: "warning",
  completed: "good",
  failed: "danger",
  canceled: "neutral",
};

const glyphs: Record<SessionStatus, StateGlyph> = {
  queued: "queued",
  assigned: "starting",
  running: "running",
  waiting: "waiting",
  completed: "completed",
  failed: "failed",
  canceled: "canceled",
};

// The meaning of each status, from the declared state machine.
export const statusMeaning = (status: SessionStatus) =>
  agentSession.states[status];

export const activeStatuses: SessionStatus[] = [
  "queued",
  "assigned",
  "running",
  "waiting",
];

const claimLabels: Record<ClaimEntity["state"], string> = {
  starting: "Starting",
  active: "Running",
  waiting: "Waiting on people",
};

const claimMeanings: Record<ClaimEntity["state"], string> = {
  starting: "Claimed; the session is starting.",
  active: "Working on the item.",
  waiting: "Waiting on answers in the item's discussions.",
};

// Why a queued session does not start, and what starts it.
export const noRunnerMeaning =
  "No machine that can run this agent is online. It starts when one is.";

export const firstName = (name: string) => {
  return name.trim().split(/\s+/)[0] ?? name;
};

type SessionLike = Pick<SessionEntity, "status"> &
  Partial<
    Pick<
      SessionEntity,
      "discardedFiles" | "waitingFor" | "mayPublish" | "reason" | "saved"
    >
  >;

// A completed session with no repository whose changes were discarded as
// it ended: the outcome is that its work was not kept, never success.
export function workNotKept(session: SessionLike | null | undefined) {
  return session?.status === "completed" && (session.discardedFiles ?? 0) > 0;
}

export const notKeptMeaning = (files: number) =>
  `No repository was linked, so the ${files === 1 ? "file" : `${files} files`} it changed ${files === 1 ? "was" : "were"} discarded. Link one and start again to keep the work.`;
type ClaimLike = Pick<ClaimEntity, "state" | "waitingThreadIds">;

export function sessionWait(session: SessionLike, noMachine = false) {
  const wait = session.waitingFor;
  const on = wait?.on;
  if (on === "held")
    return {
      label: "Agents stopped",
      text: "Work will continue when an administrator lets agents work again.",
    };
  if (wait?.on === "budget")
    return {
      label: "Waiting for budget",
      text: wait.text,
      settings: "spend",
      action: "View budget",
    };
  if (wait && (on === "sign_in" || on === "provider" || on === "rate_limit"))
    return {
      label:
        on === "sign_in"
          ? "Waiting for sign-in"
          : "Waiting for a model connection",
      text: wait.text,
      settings: "models",
      action: "Check models",
    };
  if (wait?.on === "host")
    return {
      label: "Waiting for the code host",
      text: wait.text,
      settings: "code",
      action: "Check connection",
    };
  if (
    session.status === "queued" &&
    session.reason === "recovery" &&
    (!on || on === "node" || on === "hub")
  )
    return {
      label: "Waiting to continue",
      text: session.saved
        ? "The machine stopped. Another machine can continue from the last save."
        : "The machine stopped before saving. The task will start again when a machine is ready.",
      action: "View machines",
    };
  if (
    on === "machine" ||
    on === "node" ||
    on === "slot" ||
    (!wait && noMachine)
  )
    return {
      label: "Waiting for a machine",
      text:
        wait?.text ?? "Start a machine that can run this agent or connect one.",
      action: "View machines",
    };
  if (wait) return { label: "On hold", text: wait.text };
  return null;
}

// Where a session (and the claim it works for, when there is one) stands.
// `decider` is the person who answers the agent (the agent's owner or who
// started the session): with it, waiting reads "Waiting on Ada".
export function sessionState(
  session: SessionLike | null | undefined,
  options: {
    claim?: ClaimLike | null;
    decider?: string | null;
    // Queued, and no online runner may take it (`waitsForRunner`).
    noRunner?: boolean;
  } = {},
): SessionState {
  const { claim, decider, noRunner } = options;
  const waitingOn = decider ? `Waiting on ${firstName(decider)}` : null;
  if (session?.mayPublish)
    return {
      label: "Not published",
      tone: "attention",
      glyph: "unkept",
      meaning: "Lictory saved the work because the code host did not take it.",
      active: false,
      needsPerson: true,
    };
  if (
    session?.waitingFor?.on ||
    (session?.status === "queued" && session.reason === "recovery")
  ) {
    const wait = sessionWait(session);
    if (wait)
      return {
        label: wait.label,
        tone: "attention",
        glyph: "queued",
        meaning: wait.text,
        active: true,
        needsPerson: false,
      };
  }
  if (session?.status === "queued" && noRunner)
    return {
      label: "No machine",
      tone: "attention",
      glyph: "queued",
      meaning: noRunnerMeaning,
      active: true,
      needsPerson: false,
    };
  // Its runner cannot start it, or go on with it, now.
  if (session?.waitingFor)
    return {
      label: session.status === "queued" ? "Queued" : "On hold",
      tone: "attention",
      glyph: "queued",
      meaning: session.waitingFor.text,
      active: true,
      needsPerson: false,
    };
  if (session && workNotKept(session))
    return {
      label: "Work not kept",
      tone: "attention",
      glyph: "unkept",
      meaning: notKeptMeaning(session.discardedFiles!),
      active: false,
      needsPerson: false,
    };
  if (session) {
    const status = session.status;
    const waiting = status === "waiting";
    return {
      label: waiting
        ? (waitingOn ?? statusLabels.waiting)
        : statusLabels[status],
      tone: sessionTone[status],
      glyph: glyphs[status],
      meaning: statusMeaning(status),
      active: activeStatuses.includes(status),
      needsPerson: waiting || (claim?.waitingThreadIds.length ?? 0) > 0,
    };
  }
  if (claim) {
    const waiting =
      claim.state === "waiting" || claim.waitingThreadIds.length > 0;
    return {
      label: waiting ? claimLabels.waiting : claimLabels[claim.state],
      tone: waiting ? "attention" : "info",
      glyph: waiting
        ? "waiting"
        : claim.state === "starting"
          ? "starting"
          : "running",
      meaning: claimMeanings[waiting ? "waiting" : claim.state],
      active: true,
      needsPerson: waiting,
    };
  }
  return {
    label: "Not started",
    tone: "neutral",
    glyph: "queued",
    meaning: "No agent is working on this.",
    active: false,
    needsPerson: false,
  };
}
