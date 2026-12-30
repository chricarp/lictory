import type { ClaimEntity } from "@lictory/core/claims/contracts";
import type {
  SessionEntity,
  SessionStatus,
} from "@lictory/core/factory/entities";
import type { StatusTone } from "@lictory/ui/status-chip";
import { tr, trc, msg, trServer, type Message } from "@lictory/core/i18n/text";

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
  | "unpublished"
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

// A session's status, shown with `sessionStatusLabel` (a session is feminine
// in Italian).
const statusLabels: Record<SessionStatus, Message> = {
  queued: msg("Queued", "session"),
  assigned: msg("Starting", "session"),
  running: msg("Running", "session"),
  waiting: msg("Waiting on a person", "session"),
  completed: msg("Completed", "session"),
  failed: msg("Failed", "session"),
  canceled: msg("Canceled", "session"),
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

export const statusLabel = (status: SessionStatus) =>
  trc("session", statusLabels[status]);

// The meaning of each status, as the state machine declares it
// (contracts/state-machines).
const statusMeanings: Record<SessionStatus, Message> = {
  queued: msg("Waiting for a machine that may run its agent."),
  assigned: msg("Claimed by a machine, which is preparing the workspace."),
  running: msg("The agent is working."),
  waiting: msg(
    "The agent waits on a person: a decision it asked for, or the next message.",
  ),
  completed: msg("The agent finished; its result is a claim, not proof."),
  failed: msg(
    "Stopped by an error, after its machine was lost too often, or after working longer than its agent allows.",
  ),
  canceled: msg("Stopped by a person."),
};
export const statusMeaning = (status: SessionStatus) =>
  tr(statusMeanings[status]);

export const activeStatuses: SessionStatus[] = [
  "queued",
  "assigned",
  "running",
  "waiting",
];

const claimLabels: Record<ClaimEntity["state"], Message> = {
  starting: msg("Starting", "session"),
  active: msg("Running", "session"),
  waiting: msg("Waiting on people", "session"),
};

const claimMeanings: Record<ClaimEntity["state"], Message> = {
  starting: msg("Claimed; the session is starting."),
  active: msg("Working on the item."),
  waiting: msg("Waiting on answers in the item's discussions."),
};

// Why a queued session does not start, and what starts it.
const noRunnerMeaning = msg(
  "No machine that can run this agent is online. It starts when one is.",
);

export const firstName = (name: string) => {
  return name.trim().split(/\s+/)[0] ?? name;
};

type SessionLike = Pick<SessionEntity, "status"> &
  Partial<
    Pick<
      SessionEntity,
      "waitingForTasks" | "waitingFor" | "mayPublish" | "reason" | "saved"
    >
  >;

type ClaimLike = Pick<ClaimEntity, "state" | "waitingThreadIds">;

export function sessionWait(session: SessionLike, noMachine = false) {
  const wait = session.waitingFor;
  const on = wait?.on;
  if (on === "held")
    return {
      label: tr("Agents stopped"),
      text: tr(
        "Work will continue when an administrator lets agents work again.",
      ),
    };
  if (wait?.on === "budget")
    return {
      label: tr("Waiting for budget"),
      text: trServer(wait.text),
      settings: "spend",
      action: tr("View budget"),
    };
  if (wait && (on === "sign_in" || on === "provider" || on === "rate_limit"))
    return {
      label:
        on === "sign_in"
          ? tr("Waiting for sign-in")
          : tr("Waiting for a model connection"),
      text: trServer(wait.text),
      settings: "models",
      action: tr("Check models"),
    };
  if (wait?.on === "host")
    return {
      label: tr("Waiting for the code host"),
      text: trServer(wait.text),
      settings: "code",
      action: tr("Check connection"),
    };
  if (
    session.status === "queued" &&
    session.reason === "recovery" &&
    (!on || on === "node" || on === "hub")
  )
    return {
      label: tr("Waiting to continue"),
      text: session.saved
        ? tr(
            "The machine stopped. Another machine can continue from the last save.",
          )
        : tr(
            "The machine stopped before saving. The task will start again when a machine is ready.",
          ),
      action: tr("View machines"),
    };
  if (
    on === "machine" ||
    on === "node" ||
    on === "slot" ||
    (!wait && noMachine)
  )
    return {
      label: tr("Waiting for a machine"),
      text: wait
        ? trServer(wait.text)
        : tr("Start a machine that can run this agent or connect one."),
      action: tr("View machines"),
    };
  if (wait) return { label: tr("On hold"), text: trServer(wait.text) };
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
  const waitingOn = decider
    ? tr("Waiting on {name}", { name: firstName(decider) })
    : null;
  if (session?.status === "waiting" && session.waitingForTasks)
    return {
      label: tr("Waiting for tasks"),
      tone: "info",
      glyph: "queued",
      meaning: tr(
        "The lead will resume when its wait ends. It uses no machine meanwhile.",
      ),
      active: true,
      needsPerson: false,
    };
  if (session?.mayPublish)
    return {
      label: trc("session", "Not published"),
      tone: "attention",
      glyph: "unpublished",
      meaning: tr(
        "Lictory saved the work because the code host did not take it.",
      ),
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
      label: tr("No machine"),
      tone: "attention",
      glyph: "queued",
      meaning: tr(noRunnerMeaning),
      active: true,
      needsPerson: false,
    };
  // Its runner cannot start it, or go on with it, now.
  if (session?.waitingFor)
    return {
      label:
        session.status === "queued" ? statusLabel("queued") : tr("On hold"),
      tone: "attention",
      glyph: "queued",
      meaning: trServer(session.waitingFor.text),
      active: true,
      needsPerson: false,
    };
  if (session) {
    const status = session.status;
    const waiting = status === "waiting";
    return {
      label: waiting && waitingOn ? waitingOn : statusLabel(status),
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
      label: trc("session", claimLabels[waiting ? "waiting" : claim.state]),
      tone: waiting ? "attention" : "info",
      glyph: waiting
        ? "waiting"
        : claim.state === "starting"
          ? "starting"
          : "running",
      meaning: tr(claimMeanings[waiting ? "waiting" : claim.state]),
      active: true,
      needsPerson: waiting,
    };
  }
  return {
    label: trc("session", "Not started"),
    tone: "neutral",
    glyph: "queued",
    meaning: tr("No agent is working on this."),
    active: false,
    needsPerson: false,
  };
}
