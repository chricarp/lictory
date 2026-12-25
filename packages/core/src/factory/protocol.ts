import { z } from "zod";

export const REGISTRATION_TOKEN_PREFIX = "lrt_";
// A lease lasts this long past the last heartbeat or write.
export const LEASE_SECONDS = 90;
export const ONLINE_SECONDS = 60;

export const limits = {
  // Events in one batch from the hosted worker.
  batchEvents: 200,
  // One event's serialized `data`; longer strings are cut by `boundEvent`.
  eventBytes: 16 * 1024,
  text: 12_000,
  output: 8_000,
} as const;

// ------------------------------------------------------------- harnesses

export const harnessIds = [
  "claude-code",
  "codex",
  "opencode",
  "copilot",
  "pi",
] as const;
export type HarnessId = (typeof harnessIds)[number];
export const harnessLabels: Record<HarnessId, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  copilot: "GitHub Copilot",
  pi: "Pi",
};

export const isolationModes = ["host", "container"] as const;
export type Isolation = (typeof isolationModes)[number];

// ---------------------------------------------------------------- events

// What a session's log holds. Machines write the first group; the server
// writes `status`, `user_message`, `approval_answer` and `context` (what
// Lictory told the agent besides a person's words: where it was asked, the
// quoted conversation, a policy's task).
export const sessionEventTypes = [
  "message",
  "reasoning",
  "tool_call",
  "tool_result",
  "command",
  "file_change",
  "approval_request",
  "error",
  "summary",
  "status",
  "user_message",
  "approval_answer",
  "context",
] as const;
export type SessionEventType = (typeof sessionEventTypes)[number];
const hostedEventTypes = [
  "message",
  "reasoning",
  "tool_call",
  "tool_result",
  "approval_request",
  "error",
  "status",
] as const satisfies readonly SessionEventType[];

// Status phases a hosted worker reports that move the session: the harness waits
// on a person's next message (running → waiting), and works again.
export const hostedPhases = {
  awaitingMessage: "awaiting_message",
  working: "working",
} as const;

const text = (max: number) => z.string().max(max * 2);
const shortText = z.string().max(400);

// Event payloads by type. Unknown fields are dropped; strings are bounded
// again by `boundEvent` before they are stored.
const hostedEventData = {
  message: z.object({ text: text(limits.text) }),
  reasoning: z.object({ text: text(limits.text) }),
  tool_call: z.object({
    callId: shortText,
    name: shortText,
    input: z.unknown().optional(),
    summary: shortText.optional(),
  }),
  tool_result: z.object({
    callId: shortText,
    output: text(limits.output).optional(),
    isError: z.boolean().optional(),
  }),
  approval_request: z.object({
    requestId: z.string().min(1).max(200),
    title: z.string().min(1).max(300),
    tool: shortText.optional(),
    input: z.unknown().optional(),
    reason: z.string().max(2000).optional(),
    // The tool call this request permits, when it permits one (a hosted
    // agent's asks-first connector call). Absent: a question.
    forCallId: z.string().min(1).max(200).optional(),
  }),
  error: z.object({
    message: z.string().max(4000),
    retryable: z.boolean().optional(),
  }),
  status: z.object({
    phase: z.string().max(80),
    message: z.string().max(1000).optional(),
  }),
} satisfies Record<(typeof hostedEventTypes)[number], z.ZodType>;

export const hostedEventSchema = z.discriminatedUnion(
  "type",
  hostedEventTypes.map((type) =>
    z.object({
      // The worker’s sequence for this attempt: 1, 2, 3… without gaps.
      seq: z.number().int().positive(),
      type: z.literal(type),
      at: z.string().datetime().optional(),
      data: hostedEventData[type],
    }),
  ) as unknown as [
    z.ZodObject<{
      seq: z.ZodNumber;
      type: z.ZodLiteral<(typeof hostedEventTypes)[number]>;
      at: z.ZodOptional<z.ZodString>;
      data: z.ZodType;
    }>,
  ],
);
export type HostedEvent = {
  seq: number;
  type: (typeof hostedEventTypes)[number];
  at?: string;
  data: Record<string, unknown>;
};

const cut = (value: string, max: number) =>
  value.length > max
    ? `${value.slice(0, max)}\n… (${value.length - max} more characters)`
    : value;

// Bounds every string in an event payload and the payload as a whole, so a
// runaway tool output can never bloat the log. Pure; used on both sides.
export function boundEvent(
  data: unknown,
  maxString: number = limits.text,
): Record<string, unknown> {
  const walk = (value: unknown, depth: number): unknown => {
    if (typeof value === "string") return cut(value, maxString);
    if (depth > 6) return "…";
    if (Array.isArray(value))
      return value.slice(0, 200).map((v) => walk(v, depth + 1));
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .slice(0, 100)
          .map(([k, v]) => [k.slice(0, 100), walk(v, depth + 1)]),
      );
    return value;
  };
  const bounded = (walk(data, 0) ?? {}) as Record<string, unknown>;
  if (JSON.stringify(bounded).length <= limits.eventBytes) return bounded;
  // Still too large: shrink each field, then give up on the detail.
  const shrink = (value: unknown) => {
    if (typeof value === "string") return cut(value, 1500);
    const json = JSON.stringify(value) ?? "";
    return json.length > 1500 ? cut(json, 1500) : value;
  };
  const shrunk: Record<string, unknown> = {
    ...Object.fromEntries(
      Object.entries(bounded).map(([k, v]) => [k, shrink(v)]),
    ),
    truncated: true,
  };
  return JSON.stringify(shrunk).length <= limits.eventBytes
    ? shrunk
    : { truncated: true };
}

// ------------------------------------------------------------------ usage

// What one run of a session consumed, as its harness reported it: tokens
// (input counts cached input too), turns as the harness counts them, the
// model, and a cost only when the harness itself prices the run. Lictory
// never estimates a price.
export const sessionUsage = z.object({
  inputTokens: z.number().int().nonnegative().max(1e12),
  outputTokens: z.number().int().nonnegative().max(1e12),
  turns: z.number().int().nonnegative().max(1_000_000),
  model: z.string().min(1).max(200).optional(),
  costUsd: z.number().nonnegative().max(1_000_000).optional(),
});
export type SessionUsage = z.infer<typeof sessionUsage>;

// A harness's or provider's token count as stored: a whole number, zero
// for anything missing or not a count.
export const tokenCount = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n) : 0;

// An agent's usage is summed over this many days (its sessions started
// since then).
export const USAGE_DAYS = 7;

// Several runs' usage together: the model when they all name the same one,
// the cost only when every run reported one, the turns only when every run
// that used tokens did (a harness that counts none reports 0). Null for none.
export function sumUsage(runs: readonly SessionUsage[]): SessionUsage | null {
  if (!runs.length) return null;
  const models = new Set(runs.map((r) => r.model));
  const model = models.size === 1 ? runs[0]!.model : undefined;
  const priced = runs.every((r) => r.costUsd !== undefined);
  const counted = runs.every(
    (r) => r.turns > 0 || r.inputTokens + r.outputTokens === 0,
  );
  return {
    inputTokens: runs.reduce((n, r) => n + r.inputTokens, 0),
    outputTokens: runs.reduce((n, r) => n + r.outputTokens, 0),
    turns: counted ? runs.reduce((n, r) => n + r.turns, 0) : 0,
    ...(model ? { model } : {}),
    ...(priced
      ? { costUsd: runs.reduce((n, r) => n + (r.costUsd ?? 0), 0) }
      : {}),
  };
}

// Repository addresses a machine may clone: https or ssh, never with
// credentials embedded (they would be stored and shown to everyone).
export function repositoryProblem(url: string) {
  const scp = /^[\w.-]+@[\w.-]+:[\w./~-]+$/;
  if (scp.test(url)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "Enter the repository's https or ssh clone address.";
  }
  if (!["https:", "ssh:", "http:"].includes(parsed.protocol))
    return "Enter the repository's https or ssh clone address.";
  if (parsed.search || parsed.hash)
    return "Remove the query or fragment from the repository address before sharing it.";
  if (parsed.password || (parsed.protocol !== "ssh:" && parsed.username))
    return "Remove the credentials from the address. Machines get repository access from the code host integration or their own git credentials.";
  return null;
}

// One name for a repository however its address is written: host and path,
// without scheme, user, `.git` or a trailing slash.
export function repositoryName(address: string) {
  return address
    .trim()
    .toLowerCase()
    .replace(/^[a-z+]+:\/\//, "")
    .replace(/^[^@/]*@/, "")
    .replace(/^([^/:]+):(?!\d+\/)/, "$1/")
    .replace(/\/+$/, "")
    .replace(/\.git$/, "");
}

export type InputKind =
  | "workspace"
  | "keep_open"
  | "message"
  | "interrupt"
  | "cancel"
  | "approval_answer";
