import { isDeepStrictEqual } from "node:util";
import { and, asc, eq, gt, isNotNull, isNull, not, or, sql } from "drizzle-orm";
import type { z } from "zod";
import {
  agentApproval,
  agentSession,
} from "@lictory/core/contracts/state-machines";
import * as s from "@lictory/core/db/schema";
import { requireStep } from "@lictory/core/domain/errors";
import {
  authorize,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import {
  answerText,
  deliverHeld,
  isHeld,
  pendingApprovals,
  reportedUsage,
} from "@lictory/core/factory/machines/attempts";
import {
  clockRuns,
  clockStops,
  invalid,
  MachineError,
  saveAttempt,
  words,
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
  hostService,
  moveSession,
} from "@lictory/core/factory/machines/recovery";
import { dropWork } from "@lictory/core/factory/machines/work";
import {
  boundEvent as boundForLog,
  type SessionEventType,
} from "@lictory/core/factory/protocol";
import {
  addInput,
  agentOf,
  canSteer,
  memberName,
  notifyAsked,
  threadEvent,
  threadReplies,
} from "@lictory/core/factory/sessions";
import {
  appendEvents,
  projectSession,
  steeredBy,
  updateSession,
  type SessionRow,
} from "@lictory/core/factory/store";
import { trackMembers } from "@lictory/core/factory/machines/members";
import { closeBreaker } from "@lictory/core/gateway/breaker";
import { endSignIn } from "@lictory/core/gateway/sign-ins";
import { queueNotifications } from "@lictory/core/notifications/events";
import {
  boundEvent,
  eventAgent,
  nodeEventData,
  wholeRequest,
  type NodeEvent,
  type SessionAgent,
} from "@lictory/machine-protocol/events";
import {
  savedRef,
  type eventsRequest,
  type JobInput,
  type startRequest,
} from "@lictory/machine-protocol/protocol";
import { tr } from "@lictory/core/i18n/text";

// What a machine says while it works on a session, and what people say to
// the agent meanwhile.

type Body<T extends z.ZodType> = Omit<z.output<T>, "leaseToken">;

// ------------------------------------------------------------ it begins

export const started = (
  db: Database,
  by: Machine,
  lease: Lease,
  input: Body<typeof startRequest>,
) =>
  withLease(db, by, lease, async ({ tx, session, held, publish }) => {
    // It says so again: its first answer got lost.
    if (held.stopping || !agentSession.allows(session.status, "start")) return;
    await saveAttempt(tx, held, {
      state: "running",
      startedAt: sql`now()`,
      startSha: input.branchSha ?? null,
    });
    await moveSession(
      tx,
      session,
      {
        status: "running",
        startedAt: session.startedAt ?? new Date(),
        baseSha: session.baseSha ?? input.baseSha,
      },
      { phase: "running" },
      publish,
    );
    // It read the repository, so the code host answers.
    const service = await hostService(tx, session);
    if (service) await closeBreaker(tx, service);
  });

// ----------------------------------------------------------- the log

const phase = (name: string, message?: unknown) => ({
  type: "status" as const,
  data: { phase: name, ...(message !== undefined && { message }) },
});
type Logged = {
  memberId?: string;
  type: SessionEventType;
  data: Record<string, unknown>;
};

function readEvent(event: NodeEvent): NodeEvent {
  const bounded =
    event.type === "request"
      ? wholeRequest(event.data)
      : boundEvent(event.data);
  if (!bounded)
    throw invalid(
      "This request is too large to approve safely. Send a smaller action.",
    );
  const parsed = nodeEventData[event.type].safeParse(bounded);
  if (!parsed.success)
    throw invalid(
      `Event ${event.seq} (${event.type}) is not valid: ${parsed.error.issues[0]?.message}`,
    );
  const agent = eventAgent.safeParse(event.data.agent);
  return {
    ...event,
    memberId: event.memberId ?? (agent.success ? agent.data.id : undefined),
    data: { ...parsed.data, ...(agent.success && { agent: agent.data }) },
  };
}

type Data<T extends keyof typeof nodeEventData> = z.output<
  (typeof nodeEventData)[T]
> & { agent?: z.output<typeof eventAgent> };

// A machine's event as a session's log keeps it. Null: nobody reads it.
// Requests are not among them (`ask`).
function logged(event: NodeEvent, generation: number): Logged | null {
  const { agent } = event.data as { agent?: { id: string; name: string } };
  const by = agent && { agent };
  const call = (itemId: string) => `${generation}:${itemId}`.slice(0, 400);
  switch (event.type) {
    case "message":
    case "reasoning":
    case "plan": {
      // The same text follows again, longer.
      const { text, partial } = event.data as Data<"message">;
      return partial || !text.trim()
        ? null
        : {
            type: event.type === "message" ? "message" : "reasoning",
            data: { text, ...(event.type === "plan" && { plan: true }), ...by },
          };
    }
    case "tool": {
      const { itemId, name, input, output, status } =
        event.data as Data<"tool">;
      const callId = call(itemId);
      return status === "running"
        ? {
            type: "tool_call",
            data: {
              callId,
              name,
              ...(input !== undefined && { input }),
              ...by,
            },
          }
        : {
            type: "tool_result",
            data: {
              callId,
              name,
              output: output ?? "",
              ...(status === "failed" && { isError: true }),
              ...by,
            },
          };
    }
    case "command": {
      const { itemId, command, output, exitCode, status, check } =
        event.data as Data<"command">;
      const callId = call(itemId);
      // One that never ended may have done something all the same: the next
      // attempt is told (`sinceCheckpoint`).
      return status === "running"
        ? { type: "status", data: { phase: "command", callId, command, ...by } }
        : {
            type: "command",
            data: {
              callId,
              command,
              ...(check && { check }),
              output: output ?? "",
              exitCode: exitCode ?? (status === "failed" ? 1 : null),
              ...by,
            },
          };
    }
    case "file_change": {
      const { files, diff, failed } = event.data as Data<"file_change">;
      if (failed) return phase("edit_failed", failed);
      return {
        type: "file_change",
        data: {
          changes: files.slice(0, 200),
          ...(diff && { diff }),
          ...by,
        },
      };
    }
    case "subagent": {
      const { itemId, title, name, status, childId } =
        event.data as Data<"subagent">;
      const callId = call(itemId);
      return status === "running"
        ? {
            type: "tool_call",
            data: {
              callId,
              name: name ?? "Subagent",
              summary: title,
              childId,
              ...by,
            },
          }
        : {
            type: "tool_result",
            data: {
              callId,
              name: name ?? "Subagent",
              childId,
              ...by,
              output: title,
              ...(status === "failed" && { isError: true }),
            },
          };
    }
    case "error": {
      const { message, detail, retryable } = event.data as Data<"error">;
      return {
        type: "error",
        data: { message, retryable, ...(detail && { detail }), ...by },
      };
    }
    case "status": {
      const { phase: name, message } = event.data as Data<"status">;
      if (name === "worktree")
        return { type: "status", data: { phase: name, message, generation } };
      return phase(name === "idle" ? "awaiting_message" : name, message);
    }
    case "undelivered":
      return phase("undelivered", (event.data as Data<"undelivered">).message);
    case "checkpoint": {
      const { ref, sha } = event.data as Data<"checkpoint">;
      return { type: "status", data: { phase: "checkpoint", ref, sha } };
    }
    default:
      return null;
  }
}

const ofModels = ({ type, data }: NodeEvent) =>
  (type === "error" &&
    (!!data.signInRefused || /\bAPI\b/i.test(String(data.message)))) ||
  (type === "message" && /^\s*API Error\b/.test(String(data.text)));

// A machine's clock may be wrong, and its log is still read in order.
function when(at: string) {
  const time = new Date(at);
  return Math.abs(time.getTime() - Date.now()) < 10 * 60_000
    ? time
    : new Date();
}

export async function takeEvents(
  db: Database,
  by: Machine,
  lease: Lease,
  input: Body<typeof eventsRequest>,
): Promise<{ acked: number }> {
  const result = await withLease(db, by, lease, async (on) => {
    const { tx, held } = on;
    const fresh = input.events
      .filter((e) => e.seq > held.acceptedSequence)
      .map(readEvent);
    fresh.forEach((event, i) => {
      if (event.seq !== held.acceptedSequence + i + 1)
        throw new MachineError(
          "sequence_gap",
          "Events are missing before this batch.",
          held.acceptedSequence,
        );
    });
    const acked = fresh.at(-1)?.seq ?? held.acceptedSequence;
    if (input.usage) held.reportedUsage = reportedUsage(held, input.usage);
    if (fresh.length || input.usage)
      await saveAttempt(tx, held, {
        acceptedSequence: acked,
        reportedUsage: held.reportedUsage,
      });
    if (fresh.length) await follow(on, fresh);
    return { acked };
  });
  return result!;
}

const approvalsOf = (session: SessionRow) =>
  and(
    eq(s.agentApproval.organizationId, session.organizationId),
    eq(s.agentApproval.sessionId, session.id),
  );
const requestOf = (session: SessionRow, held: Attempt, requestId: string) =>
  and(
    approvalsOf(session),
    eq(s.agentApproval.generation, held.generation),
    eq(s.agentApproval.requestKey, `${held.generation}:${requestId}`),
  );

// Writes the log and lets it change the session: open requests, checkpoints,
// idle and working.
async function follow(on: Held, events: NodeEvent[]): Promise<void> {
  const { tx, held, publish } = on;
  let { session } = on;
  const set: Partial<SessionRow> = {};
  let turn: "idle" | "failed" | "working" | null = null;
  let stands = false;
  let ended: string | undefined;
  const said: (Logged & { at: Date })[] = [];
  const asked: { id: string; index: number }[] = [];
  const sameAnswer: string[] = [];
  const updates: SessionAgent[] = [];
  for (const event of events) {
    const at = when(event.at);
    if (event.type === "checkpoint") {
      const { ref, sha } = event.data as Data<"checkpoint">;
      // A machine names only refs of its own session and attempt, so it
      // cannot point a later one elsewhere.
      if (
        ref.startsWith(savedRef(session.id, held.generation, 0).slice(0, -1))
      ) {
        await dropWork(tx, session);
        Object.assign(set, {
          checkpointRef: ref,
          checkpointSha: sha,
          // Whatever happened before, it got further.
          ...(sha !== session.checkpointSha && { recoveries: 0 }),
        });
      }
    }
    // Its session was taken away. What it saves still counts, and nothing
    // else; that its models are closed is no news.
    if (held.stopping) {
      const log = event.type !== "request" && !ofModels(event);
      const entry = log && logged(event, held.generation);
      if (entry) said.push({ ...entry, at, memberId: event.memberId });
      continue;
    }
    if (event.type === "agent") {
      updates.push(event.data as Data<"agent">);
      continue;
    }
    if (event.type === "request") {
      const added = await ask(tx, session, held, event);
      if (added) {
        const { id, answer, entry } = added;
        if (answer) sameAnswer.push(id);
        else asked.push({ id, index: said.length });
        said.push({ ...entry, at, memberId: event.memberId });
      }
      continue;
    }
    if (event.type === "status") {
      const { phase: name, failed } = event.data as Data<"status">;
      if (name === "idle") turn = failed ? "failed" : "idle";
      if (name === "working") turn = "working";
      if (name !== "worktree")
        stands = ["publishing", "saving", "preparing", "setup"].includes(name);
    }
    if (event.type === "error") {
      const { signInRefused, message, agent } = event.data as Data<"error">;
      const participant = agent?.participantId;
      const connection = participant
        ? held.crewConnections[participant]
        : held.connectionId;
      const plan =
        connection && held.plans.includes(connection) ? connection : null;
      const trouble = participant
        ? held.crewTrouble[participant]
        : held.trouble;
      if (signInRefused && plan) {
        await endSignIn(
          tx,
          session.organizationId,
          held.runnerId,
          plan,
          message.slice(0, 1000),
        );
        const refused = {
          on: "sign_in" as const,
          text: tr("Somebody has to sign in again on this machine."),
          since: new Date().toISOString(),
          connectionId: plan,
        };
        if (participant) {
          held.crewTrouble[participant] = refused;
          await saveAttempt(tx, held, { crewTrouble: held.crewTrouble });
        } else {
          held.trouble = refused;
          await saveAttempt(tx, held, { trouble: refused });
        }
      } else if (trouble && /\bAPI\b/i.test(message)) {
        // Lictory knows better than the coding tool why its model is away.
        said.push({
          type: "error",
          data: {
            message: trouble.text,
            ...(agent && { agent }),
            detail: message.slice(0, 1000),
            retryable: true,
          },
          at,
          memberId: event.memberId,
        });
        continue;
      }
    }
    if (event.type === "undelivered")
      await undelivered(
        tx,
        session,
        held,
        (event.data as Data<"undelivered">).input,
      );
    if (event.type === "request_withdrawn") {
      // The agent no longer waits for it. That is never an answer.
      const [expired] = await tx
        .update(s.agentApproval)
        .set({
          status: "expired",
          decidedAt: new Date(),
          note: tr("The agent withdrew it."),
        })
        .where(
          and(
            requestOf(
              session,
              held,
              (event.data as Data<"request_withdrawn">).requestId,
            ),
            eq(s.agentApproval.status, "pending"),
          ),
        )
        .returning({
          id: s.agentApproval.id,
          requestId: s.agentApproval.requestKey,
        });
      if (expired) {
        ended = expired.id;
        const index = asked.findIndex((a) => a.id === expired.id);
        if (index >= 0) asked.splice(index, 1);
        said.push({
          type: "status",
          data: {
            phase: "request_closed",
            requestId: expired.requestId,
            outcome: "withdrawn",
          },
          at,
        });
      }
      continue;
    }
    const entry = logged(event, held.generation);
    if (entry) said.push({ ...entry, at, memberId: event.memberId });
  }

  if (updates.length)
    Object.assign(set, await trackMembers(tx, session, updates));
  // A helper's words are not the agent's answer to a person.
  const replies = await threadReplies(
    tx,
    session,
    said.map((e) => ({ type: e.data.agent ? "reasoning" : e.type })),
  );
  const first = session.eventSequence + 1;
  session = await updateSession(tx, session, {
    ...set,
    eventSequence: await appendEvents(tx, session, said),
  });
  for (const id of sameAnswer) session = await answerAgain(tx, session, id);
  if (ended) {
    const inputSequence = await deliverHeld(tx, session);
    if (inputSequence !== session.inputSequence)
      session = await updateSession(tx, session, { inputSequence });
  }

  const open = await pendingApprovals(tx, session);
  const before = session.status;
  const tell = () => {
    const heard = [
      ...asked.map(({ id, index }) => ({
        sequence: first + index,
        event: threadEvent(session, "approval_requested", id),
      })),
      ...replies.map((sequence) => ({
        sequence,
        event: {
          ...threadEvent(session, "agent_message"),
          eventSequence: sequence,
        },
      })),
    ].toSorted((a, b) => a.sequence - b.sequence);
    if (ended) publish(threadEvent(session, "approval_answered", ended));
    for (const { event } of heard) publish(event);
  };
  if (turn === "failed" && held.trouble && !open) {
    // The work is saved. It goes on when the model does.
    tell();
    await giveBack(
      tx,
      session,
      held,
      { state: "released", ...because(held.trouble) },
      publish,
    );
    return;
  }
  const busy = session.workingCount > 0;
  const waits = !busy && (open || turn === "idle" || turn === "failed");
  if (waits && agentSession.allows(before, "wait")) {
    await saveAttempt(tx, held, { state: "waiting", ...clockStops });
    session = await moveSession(
      tx,
      session,
      { status: "waiting" },
      { phase: "waiting" },
      // The request says it itself.
      open ? () => undefined : publish,
    );
    if (!open) await notifyWaiting(tx, session);
  } else if (
    !waits &&
    (busy || turn === "working" || ended) &&
    before === "waiting" &&
    agentSession.allows(before, "resume")
  ) {
    await saveAttempt(tx, held, { state: "running", ...clockRuns });
    session = await moveSession(
      tx,
      session,
      { status: "running" },
      { phase: "running" },
      publish,
    );
  } else {
    if (stands) await saveAttempt(tx, held, clockStops);
    else if ((busy || turn === "working") && !waits && held.clockStoppedAt)
      await saveAttempt(tx, held, clockRuns);
    await projectSession(tx, session);
  }
  if (asked.length)
    await notifyAsked(
      tx,
      session,
      asked.map((a) => a.id),
    );
  tell();
}

async function notifyWaiting(tx: Tx, session: SessionRow) {
  const agent = await agentOf(tx, session);
  await queueNotifications(tx, session.organizationId, [
    {
      userIds: [session.requestedById],
      kind: "agent_session_waiting",
      actorId: null,
      detail: {
        sessionId: session.id,
        sessionTitle: session.title,
        agentId: agent.id,
        agentName: agent.name,
      },
      dedupeKey: `agent-session-waiting:${session.id}:${session.eventSequence}`,
    },
  ]);
}

// ------------------------------------------------------- what it asks

async function ask(
  tx: Tx,
  session: SessionRow,
  held: Attempt,
  event: NodeEvent,
) {
  const data = event.data as Data<"request">;
  const permission = data.kind === "permission";
  const action = data.action as { kind?: unknown } | null | undefined;
  const id = crypto.randomUUID();
  const requestKey = `${held.generation}:${data.requestId}`;
  const title = data.agent
    ? `${data.agent.name} asks — ${data.title}`.slice(0, 400)
    : data.title;
  const detail = {
    ...(event.memberId && { memberId: event.memberId }),
    ...(data.agent && { agent: data.agent }),
    ...(permission
      ? {
          tool: words(action?.kind) || "permission",
          input: data.action ?? null,
        }
      : { tool: null, input: null }),
    reason: data.detail ?? null,
    ...(!permission && {
      options: data.options,
      ...(data.multiple && { multiple: true }),
    }),
  };
  const [added] = await tx
    .insert(s.agentApproval)
    .values({
      id,
      organizationId: session.organizationId,
      sessionId: session.id,
      requestKey,
      generation: held.generation,
      title,
      // Whole: a person decides about all of it.
      detail,
    })
    .onConflictDoNothing()
    .returning({ id: s.agentApproval.id });
  if (!added)
    throw invalid(
      "A request ID cannot be used again in one attempt. Send a new one.",
    );
  return {
    id,
    answer: await earlierAnswer(tx, session, { id, title, detail }),
    entry: {
      type: "approval_request" as const,
      // The log shows it; the request itself has all of it.
      data: boundForLog({
        requestId: requestKey,
        title,
        ...(data.agent && { agent: data.agent }),
        ...(permission && { tool: detail.tool, input: detail.input }),
        ...(data.detail && { reason: data.detail }),
        ...(!permission && data.options.length && { options: data.options }),
        approvalId: id,
      }),
    },
  };
}

// Somebody answered while no agent was there, and the next one asks exactly
// the same. The decision is theirs and still stands, once, if they may still
// make it.
async function earlierAnswer(
  tx: Tx,
  session: SessionRow,
  asked: { id: string; title: string; detail: Record<string, unknown> },
) {
  const carried = await tx
    .select()
    .from(s.agentApproval)
    .where(
      and(
        approvalsOf(session),
        s.agentApproval.carried,
        isNotNull(s.agentApproval.generation),
        isNotNull(s.agentApproval.decidedById),
        eq(s.agentApproval.title, asked.title),
      ),
    )
    .orderBy(asc(s.agentApproval.createdAt));
  const same = carried.find((row) =>
    isDeepStrictEqual(row.detail, JSON.parse(JSON.stringify(asked.detail))),
  );
  if (!same) return false;
  const person = same.decidedById!;
  const member = await authorize(tx, person, session.organizationId).catch(
    () => null,
  );
  if (
    !member ||
    !(await canSteer(tx, session, await agentOf(tx, session), member))
  )
    return false;
  await tx
    .update(s.agentApproval)
    .set({ carried: false })
    .where(and(approvalsOf(session), eq(s.agentApproval.id, same.id)));
  await tx
    .update(s.agentApproval)
    .set({
      status: same.status,
      decidedById: person,
      decidedAt: new Date(),
      note: same.note,
    })
    .where(and(approvalsOf(session), eq(s.agentApproval.id, asked.id)));
  return true;
}

// Hands the agent the answer it was given before.
async function answerAgain(tx: Tx, session: SessionRow, id: string) {
  const [approval] = await tx
    .select()
    .from(s.agentApproval)
    .where(and(approvalsOf(session), eq(s.agentApproval.id, id)));
  const { status, decidedById, title, note, requestKey } = approval!;
  const data = {
    requestId: requestKey,
    approvalId: id,
    title,
    decision:
      status === "approved"
        ? "approve"
        : status === "answered"
          ? "answer"
          : "deny",
    note,
    byId: decidedById,
    byName: await memberName(tx, decidedById!),
  };
  const sequence = await addInput(
    tx,
    session,
    "approval_answer",
    data,
    decidedById,
  );
  return updateSession(tx, session, {
    inputSequence: await deliverHeld(tx, session, sequence),
    eventSequence: await appendEvents(tx, session, [
      { type: "approval_answer", data: { ...data, again: true } },
    ]),
    steeredBy: steeredBy(session, decidedById),
  });
}

// The agent's program refused what a person sent. An answer opens its
// question again; a message stands in the log as not delivered.
async function undelivered(
  tx: Tx,
  session: SessionRow,
  held: Attempt,
  sequence: number,
) {
  const [input] = await tx
    .select({ data: s.agentSessionInput.data })
    .from(s.agentSessionInput)
    .where(
      and(
        eq(s.agentSessionInput.organizationId, session.organizationId),
        eq(s.agentSessionInput.sessionId, session.id),
        eq(s.agentSessionInput.sequence, sequence),
        eq(s.agentSessionInput.kind, "approval_answer"),
      ),
    );
  if (!input) return;
  const [approval] = await tx
    .select()
    .from(s.agentApproval)
    .where(
      and(
        approvalsOf(session),
        eq(s.agentApproval.generation, held.generation),
        eq(s.agentApproval.id, String(input.data.approvalId)),
      ),
    )
    .for("update");
  if (!approval || !agentApproval.allows(approval.status, "reopen")) return;
  requireStep(agentApproval, approval.status, "reopen");
  await tx
    .update(s.agentApproval)
    .set({
      status: "pending",
      decidedById: null,
      decidedAt: null,
      note: null,
      carried: false,
    })
    .where(and(approvalsOf(session), eq(s.agentApproval.id, approval.id)));
}

// ------------------------------------------------- what people say to it

// A person's words matched to what the agent offered to choose from.
export function chosen(
  detail: Record<string, unknown>,
  note: string | null,
): { optionIds: string[]; text: string | null } {
  const options = Array.isArray(detail.options)
    ? (detail.options as { id: string; label: string }[])
    : [];
  if (!note || !options.length) return { optionIds: [], text: note };
  const find = (word: string) =>
    options.find((o) =>
      [o.label, o.id].some(
        (name) => name.trim().toLowerCase() === word.trim().toLowerCase(),
      ),
    )?.id;
  const whole = find(note);
  if (whole) return { optionIds: [whole], text: null };
  if (detail.multiple) {
    const ids = note
      .split(/[,\n]/)
      .filter((w) => w.trim())
      .map(find);
    if (ids.length && ids.every((id) => id !== undefined))
      return { optionIds: [...new Set(ids)], text: null };
  }
  return { optionIds: [], text: note };
}

// What people said after `after`. Asking for it confirms that everything up
// to `after` reached the agent.
export const readInputs = (
  db: Database,
  by: Machine,
  lease: Lease,
  after: number,
) =>
  withLease(db, by, lease, async ({ tx, session, held }) => {
    if (after > session.inputSequence)
      throw invalid("There is no such input yet.");
    const heard = Math.max(held.inputAcked, after);
    if (heard > held.inputAcked)
      await saveAttempt(tx, held, { inputAcked: heard });
    const i = s.agentSessionInput;
    const carriedOver = or(
      eq(i.kind, "message"),
      and(eq(i.kind, "approval_answer"), isNull(s.agentApproval.generation)),
    );
    const rows = await tx
      .select({ input: i, approval: s.agentApproval })
      .from(i)
      .leftJoin(
        s.agentApproval,
        and(
          approvalsOf(session),
          sql`${i.data}->>'approvalId' = ${s.agentApproval.id}`,
        ),
      )
      .where(
        and(
          eq(i.organizationId, session.organizationId),
          eq(i.sessionId, session.id),
          gt(i.sequence, after),
          sql`${i.kind} <> 'workspace' and ${i.data}->>'workspaceAttempt' is distinct from ${held.id}`,
          not(isHeld),
          // Only words carry over. An earlier attempt's answers and controls
          // are never sent again.
          or(
            gt(i.sequence, held.inputCursor),
            and(carriedOver, gt(i.sequence, held.prompted)),
          ),
        ),
      )
      .orderBy(asc(i.sequence))
      .limit(100);
    const inputs = rows.flatMap(({ input, approval }): JobInput[] => {
      const { sequence: seq, kind, data } = input;
      const target =
        typeof data.memberId === "string" ? { memberId: data.memberId } : {};
      if (kind === "message")
        return [
          {
            seq,
            kind: "message",
            ...target,
            text: words(data.text),
            from: words(data.authorName, "A person"),
          },
        ];
      if (kind === "keep_open")
        return [{ seq, kind, open: data.open === true }];
      if (kind === "interrupt") return [{ seq, kind: "interrupt", ...target }];
      if (kind === "cancel") return [{ seq, kind: "stop" }];
      if (kind !== "approval_answer" || !approval) return [];
      if (approval.generation === null)
        return [
          {
            seq,
            kind: "message",
            ...target,
            text: answerText(approval.title, data),
            from: words(data.byName, "A person"),
          },
        ];
      const note = typeof data.note === "string" ? data.note : null;
      const decision = data.decision as "approve" | "deny" | "answer";
      return [
        {
          seq,
          kind: "answer",
          requestId: approval.requestKey.slice(
            `${approval.generation}:`.length,
          ),
          decision,
          ...(decision === "answer"
            ? chosen(approval.detail, note)
            : { optionIds: [], text: note }),
        },
      ];
    });
    return { sessionId: session.id, inputs, parkForTasks: !!session.taskWait };
  });
