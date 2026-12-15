import type { ModelMessage } from "ai";
import { z } from "zod";

// A hosted session's conversation with its model, rebuilt from the
// session's event log (docs/internals/factory.md#hosted-sessions). The log is
// the checkpoint: whichever worker runs the next step reads the run's events
// and continues, so a session that waited on a person for a day, or whose
// worker stopped, resumes exactly where its log says it was.
//
// A run starts at the last `queued` status (the start, or a person's retry,
// which starts over from the task). Within it:
// - each model step begins with a hidden `model_step` status, written before
//   the model is called, then its text (`message`) and tool calls;
// - a tool call's result is its `tool_result`; an `ask_person` call is the
//   question it raised (`approval_request`), answered by the person's
//   `approval_answer`; `finish` is recorded as the session's completion;
// - people's messages (`user_message`) reach the model at the first step
//   that began after they were written, after the results of the step they
//   arrived during, so the model never reads a message as if it came before
//   an answer it gave without it.

export const ASK_PERSON = "ask_person";
// What a question to a person carries: a hosted agent's ask_person and a
// runner agent's askPerson capability ask the same way.
export const askPersonInput = z.object({
  question: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .describe("One clear question, in a sentence."),
  why: z
    .string()
    .max(2000)
    .optional()
    .describe("What you need the answer for, and what you found so far."),
});
export const FINISH = "finish";
export const LOAD_TOOLS = "load_tools";
export const MODEL_STEP = "model_step";
// Written once before a step's calls start running: a call without a result
// after it may have run (a stopped worker's); before it, none has.
export const SETTLING = "settling";

export type LogEvent = {
  sequence: number;
  type: string;
  data: Record<string, unknown>;
};

export type ToolCall = {
  callId: string;
  name: string;
  input: Record<string, unknown>;
  sequence: number;
  result: { output: string; isError: boolean } | null;
  // ask_person: the question it raised.
  asked: boolean;
  // A connector tool that asks a person first: its approval request and
  // the person's decision (null while it waits).
  approval?: { requestId: string; decision: string | null };
};

type Step = {
  marker: number;
  text: string;
  calls: ToolCall[];
};

export type Run = {
  messages: ModelMessage[];
  // Model steps the run has taken (each marker counts, so a step whose
  // worker stopped mid-call still uses the budget).
  steps: number;
  // Calls of the last step without a result: work a stopped worker left,
  // or a question waiting for its answer.
  pending: ToolCall[];
  // People's messages no step has read yet.
  undelivered: boolean;
  // A person interrupted the agent and has not written since.
  interrupted: boolean;
  // The agent's last words, the summary when it ends without `finish`.
  lastText: string;
  // Sequence of the run's last event.
  through: number;
  // The last step's calls started running (its `settling` marker).
  settleStarted: boolean;
};

const str = (value: unknown) => (typeof value === "string" ? value : "");

// The events of the current run: after the last `queued` status.
export function runEvents(events: readonly LogEvent[]) {
  let start = -1;
  events.forEach((event, index) => {
    if (event.type === "status" && event.data.phase === "queued") start = index;
  });
  return events.slice(start + 1);
}

// What the person's answer to an `ask_person` call tells the model.
function answerOutput(data: Record<string, unknown>) {
  const by = str(data.byName) || "The person";
  const note = str(data.note);
  if (data.decision === "answer") return `${by} answered: ${note}`;
  if (data.decision === "approve") return `${by} approved.`;
  return note
    ? `${by} declined to answer: ${note}`
    : `${by} declined to answer.`;
}

export function rebuildRun(input: {
  task: string;
  // Messages a person's retry carried over from the earlier run.
  carried: readonly string[];
  events: readonly LogEvent[];
}): Run {
  const events = runEvents(input.events);
  const steps: Step[] = [];
  // Messages by the step they reach: -1 before the first step.
  const messagesAt = new Map<number, string[]>();
  const calls = new Map<string, ToolCall>();
  let lastAwait = 0;
  let lastInterrupt = 0;
  let lastUserMessage = 0;
  let lastSettling = 0;
  let through = 0;
  const approvals = new Map<string, ToolCall>();
  for (const event of events) {
    through = event.sequence;
    const data = event.data;
    switch (event.type) {
      case "status":
        if (data.phase === MODEL_STEP)
          steps.push({ marker: event.sequence, text: "", calls: [] });
        else if (data.phase === "awaiting_message") lastAwait = event.sequence;
        else if (data.phase === "interrupt_requested")
          lastInterrupt = event.sequence;
        else if (data.phase === SETTLING) lastSettling = event.sequence;
        break;
      case "message": {
        const step = steps.at(-1);
        if (step)
          step.text = step.text
            ? `${step.text}\n${str(data.text)}`
            : str(data.text);
        break;
      }
      case "tool_call": {
        const step = steps.at(-1);
        if (!step) break;
        const call: ToolCall = {
          callId: str(data.callId),
          name: str(data.name),
          input:
            data.input && typeof data.input === "object"
              ? (data.input as Record<string, unknown>)
              : {},
          sequence: event.sequence,
          result: null,
          asked: false,
        };
        step.calls.push(call);
        calls.set(call.callId, call);
        break;
      }
      case "tool_result": {
        const call = calls.get(str(data.callId));
        if (call && !call.result)
          call.result = {
            output: str(data.output),
            isError: data.isError === true,
          };
        break;
      }
      case "approval_request": {
        // A connector call that asks a person first: the request belongs to
        // that call.
        const owner = calls.get(str(data.forCallId));
        if (str(data.forCallId) && owner) {
          owner.approval = { requestId: str(data.requestId), decision: null };
          approvals.set(str(data.requestId), owner);
          break;
        }
        // An `ask_person` call is recorded as the question it raised.
        const step = steps.at(-1);
        if (!step) break;
        const call: ToolCall = {
          callId: str(data.requestId),
          name: ASK_PERSON,
          input: {
            question: str(data.title),
            ...(str(data.reason) ? { why: str(data.reason) } : {}),
          },
          sequence: event.sequence,
          result: null,
          asked: true,
        };
        step.calls.push(call);
        calls.set(call.callId, call);
        break;
      }
      case "approval_answer": {
        const approved = approvals.get(str(data.requestId));
        if (approved?.approval) {
          approved.approval.decision = str(data.decision) || "deny";
          break;
        }
        const call = calls.get(str(data.requestId));
        if (call && !call.result)
          call.result = { output: answerOutput(data), isError: false };
        break;
      }
      case "user_message": {
        const at = steps.length - 1;
        messagesAt.set(at, [...(messagesAt.get(at) ?? []), str(data.text)]);
        lastUserMessage = event.sequence;
        break;
      }
    }
  }
  const messages: ModelMessage[] = [
    { role: "user", content: input.task },
    ...input.carried.map((text): ModelMessage => ({
      role: "user",
      content: text,
    })),
    ...(messagesAt.get(-1) ?? []).map((text): ModelMessage => ({
      role: "user",
      content: text,
    })),
  ];
  let lastText = "";
  steps.forEach((step, index) => {
    const last = index === steps.length - 1;
    if (step.text || step.calls.length) {
      if (step.text.trim()) lastText = step.text.trim();
      messages.push({
        role: "assistant",
        content: [
          ...(step.text ? [{ type: "text" as const, text: step.text }] : []),
          ...step.calls.map((call) => ({
            type: "tool-call" as const,
            toolCallId: call.callId,
            toolName: call.name,
            input: call.input,
          })),
        ],
      });
      // Every call needs a result before the model goes on. The last
      // step's open calls are the executor's to settle; an earlier one
      // without a result (never expected) reads as one.
      const answered = step.calls.filter((c) => c.result !== null || !last);
      if (answered.length)
        messages.push({
          role: "tool",
          content: answered.map((call) => ({
            type: "tool-result" as const,
            toolCallId: call.callId,
            toolName: call.name,
            output: call.result
              ? call.result.isError
                ? { type: "error-text" as const, value: call.result.output }
                : { type: "text" as const, value: call.result.output }
              : {
                  type: "error-text" as const,
                  value: "No result was recorded for this call.",
                },
          })),
        });
    }
    for (const text of messagesAt.get(index) ?? [])
      messages.push({ role: "user", content: text });
  });
  const lastStep = steps.at(-1);
  return {
    messages,
    steps: steps.length,
    pending: lastStep?.calls.filter((c) => !c.result) ?? [],
    undelivered: (messagesAt.get(steps.length - 1)?.length ?? 0) > 0,
    interrupted: lastInterrupt > lastAwait && lastInterrupt > lastUserMessage,
    lastText,
    through,
    settleStarted: !!lastStep && lastSettling > lastStep.marker,
  };
}
