import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { boundInput } from "@lictory/core/capabilities/agent";
import type {
  AnyCapability,
  CapabilityContext,
  Principal,
} from "@lictory/core/capabilities/core";
import { toCapabilityError } from "@lictory/core/capabilities/errors";
import { capabilitiesFor, invoke } from "@lictory/core/capabilities/registry";
import { ASK_PERSON, FINISH } from "@lictory/core/factory/hosted/conversation";

// A hosted agent's tools: every capability its principal may call (the
// session's agent, owner ∩ scope, as for its session token over MCP, so a
// person's decisions and browser-only operations are never among them and
// new capabilities appear by themselves), plus two of the session's own.
// No tool executes inside the model call: the executor records each call in
// the session's log first, then runs it (docs/internals/factory.md#hosted-sessions).

// Results are recorded in the log, which bounds an event; the model reads
// exactly what was recorded, so a resumed session sees the same thing.
const MAX_RESULT = 10_000;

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
export const finishInput = z.object({
  summary: z
    .string()
    .trim()
    .min(1)
    .max(12_000)
    .describe("What you did and what remains, in a few sentences."),
});

export function hostedCapabilities(principal: Principal) {
  return new Map(
    capabilitiesFor(principal)
      // The session is bound to its organization.
      .filter((c) => c.name !== "listOrganizations")
      .map((c) => [c.name, c] as const),
  );
}

export function hostedTools(
  capabilities: ReadonlyMap<string, AnyCapability>,
  organizationId: string,
): ToolSet {
  const tools: ToolSet = {};
  for (const capability of capabilities.values())
    tools[capability.name] = tool({
      description: capability.description,
      inputSchema: boundInput(capability, { organizationId, mutationId: true }),
    });
  tools[ASK_PERSON] = tool({
    description:
      "Ask the person who started this session (or your owner) a question you cannot answer with your tools, and wait for their answer. Use it for decisions and missing information, not for permission to use a tool.",
    inputSchema: askPersonInput,
  });
  tools[FINISH] = tool({
    description:
      "End the session with a summary of what you did and what remains. Call it once, when the task is done or cannot be done.",
    inputSchema: finishInput,
  });
  return tools;
}

const shapeOf = (capability: AnyCapability) =>
  capability.input instanceof z.ZodObject
    ? (capability.input.shape as Record<string, unknown>)
    : {};

// The input recorded with a call: the model's, plus a retry key for
// commands that take one, so running it again repeats the same mutation.
export function recordedInput(
  capability: AnyCapability | undefined,
  input: unknown,
) {
  const fields =
    input && typeof input === "object" && !Array.isArray(input)
      ? { ...(input as Record<string, unknown>) }
      : {};
  delete fields.organizationId;
  if (capability && "mutationId" in shapeOf(capability))
    fields.mutationId = crypto.randomUUID();
  return fields;
}

// Whether running a call again after its result was lost is safe: a query,
// a command with a retry key, or an idempotent command inside Lictory. As
// in Litto, anything else is never repeated without saying so.
export function replayable(capability: AnyCapability) {
  return (
    capability.kind === "query" ||
    "mutationId" in shapeOf(capability) ||
    (capability.idempotent === true && !capability.external)
  );
}

export async function runCapability(
  ctx: CapabilityContext,
  capability: AnyCapability,
  organizationId: string,
  input: Record<string, unknown>,
) {
  const scoped = "organizationId" in shapeOf(capability);
  let outcome: unknown;
  let isError = false;
  try {
    outcome = {
      ok: true,
      result: await invoke(
        ctx,
        capability.name,
        scoped ? { ...input, organizationId } : input,
      ),
    };
  } catch (error) {
    isError = true;
    outcome = { ok: false, error: toCapabilityError(error).toJSON() };
  }
  return { output: cutResult(JSON.stringify(outcome) ?? "null"), isError };
}

export function cutResult(text: string) {
  return text.length > MAX_RESULT
    ? `${text.slice(0, MAX_RESULT)}… (cut: ${text.length - MAX_RESULT} more characters; narrow the query)`
    : text;
}
