import { z } from "zod";

// The runner protocol (`/api/runner/v1/*`), shared by the server and
// `apps/runner`. It is outbound-only from the runner: HTTPS requests with a
// bearer runner credential, long-polls for assignments and steering. Every
// write about a session carries the lease token of the claim that produced
// it, so a runner that lost its lease cannot overwrite a newer attempt.
//
// This module depends on zod alone: the runner binary bundles it.

export const RUNNER_PROTOCOL = 1;
export const RUNNER_API = "/api/runner/v1";

export const REGISTRATION_TOKEN_PREFIX = "lrt_";
export const RUNNER_CREDENTIAL_PREFIX = "lcr_";

// The longest a long-poll waits before answering "nothing yet".
export const MAX_POLL_SECONDS = 25;
// A lease lasts this long past the runner's last heartbeat or write.
export const LEASE_SECONDS = 90;
// The runner heartbeats this often; a runner unseen for three heartbeats
// is offline.
export const HEARTBEAT_SECONDS = 15;
export const ONLINE_SECONDS = 60;

export const limits = {
  // Events in one batch, and the batch's serialized size.
  batchEvents: 200,
  batchBytes: 512 * 1024,
  // One event's serialized `data`; longer strings are cut by `boundEvent`.
  eventBytes: 16 * 1024,
  text: 12_000,
  output: 8_000,
  // Model proxy request body.
  modelRequestBytes: 4 * 1024 * 1024,
} as const;

// ------------------------------------------------------------- harnesses

export const harnessIds = [
  "claude-code",
  "codex",
  "opencode",
  "gemini",
  // On a machine only.
  "copilot",
  "pi",
  "lictory",
] as const;
export type HarnessId = (typeof harnessIds)[number];
export const harnessLabels: Record<HarnessId, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  gemini: "Gemini CLI",
  copilot: "GitHub Copilot",
  pi: "Pi",
  lictory: "Lictory (built in)",
};

export const isolationModes = ["host", "container"] as const;
export type Isolation = (typeof isolationModes)[number];

// ---------------------------------------------------------------- events

// What a session's log holds. Runners write the first group; the server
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
export const runnerEventTypes = [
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
] as const satisfies readonly SessionEventType[];

// Status phases a runner reports that move the session: the harness waits
// on a person's next message (running → waiting), and works again
// (waiting → running, once no approval request is pending). `held`: the
// runner cannot go on now (a budget, a provider that is down) and says why
// in `message`; the work clock stops until it works again. `request_closed`:
// a request the runner raised needs no answer any more, with `outcome` and,
// when a person answered it, their name in `by`.
export const runnerPhases = {
  awaitingMessage: "awaiting_message",
  working: "working",
  held: "held",
  requestClosed: "request_closed",
} as const;

const text = (max: number) => z.string().max(max * 2);
const shortText = z.string().max(400);

// Event payloads by type. Unknown fields are dropped; strings are bounded
// again by `boundEvent` before they are stored.
export const runnerEventData = {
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
  command: z.object({
    callId: shortText.optional(),
    command: text(4000),
    output: text(limits.output).optional(),
    exitCode: z.number().int().nullable().optional(),
    durationMs: z.number().int().nonnegative().optional(),
  }),
  file_change: z.object({
    changes: z
      .array(
        z.object({
          path: z.string().max(1000),
          kind: z.enum(["add", "modify", "delete", "rename"]),
          additions: z.number().int().nonnegative().optional(),
          deletions: z.number().int().nonnegative().optional(),
        }),
      )
      .max(200),
    diff: text(limits.output).optional(),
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
  summary: z.object({ text: text(limits.text) }),
  status: z.object({
    phase: z.string().max(80),
    requestId: z.string().min(1).max(200).optional(),
    message: z.string().max(1000).optional(),
    until: z.iso.datetime().optional(),
    outcome: z.enum(["answered", "withdrawn"]).optional(),
    by: z.string().max(200).optional(),
  }),
} satisfies Record<(typeof runnerEventTypes)[number], z.ZodType>;

export const runnerEventSchema = z.discriminatedUnion(
  "type",
  runnerEventTypes.map((type) =>
    z.object({
      // The runner's sequence for this attempt: 1, 2, 3… without gaps.
      seq: z.number().int().positive(),
      type: z.literal(type),
      at: z.string().datetime().optional(),
      data: runnerEventData[type],
    }),
  ) as unknown as [
    z.ZodObject<{
      seq: z.ZodNumber;
      type: z.ZodLiteral<(typeof runnerEventTypes)[number]>;
      at: z.ZodOptional<z.ZodString>;
      data: z.ZodType;
    }>,
  ],
);
export type RunnerEvent = {
  seq: number;
  type: (typeof runnerEventTypes)[number];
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

// --------------------------------------------------------------- requests

const harnessReport = z
  .array(
    z.object({
      id: z.enum(harnessIds),
      version: z.string().max(80).nullable(),
      // What the harness does without asking a person, as the runner's
      // configuration sets it: Claude Code's permission mode, Codex's
      // sandbox. Older runners do not report it.
      permissions: z.string().max(40).optional(),
    }),
  )
  .max(harnessIds.length);

export const machineReport = z.object({
  os: z.string().max(40),
  arch: z.string().max(40),
  version: z.string().max(40),
  hostname: z.string().max(200).optional(),
  harnesses: harnessReport,
  labels: z.array(z.string().min(1).max(40)).max(20).optional(),
  maxSessions: z.number().int().min(1).max(64),
  isolation: z.enum(isolationModes),
});
export type MachineReport = z.infer<typeof machineReport>;

// Why something cannot start now, in words a person can act on, and when
// that ends if it ends by itself.
export const workWait = z.object({
  text: z.string().trim().min(1).max(400),
  until: z.iso.datetime().nullable(),
});
export type WorkWait = z.infer<typeof workWait>;

// Repository addresses a runner may clone: https or ssh, never with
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
    return "Remove the credentials from the address. Runners get repository access from the code host integration or their own git credentials.";
  return null;
}

// A fleet can also name a repository as host/owner/repo or host/owner/*.
const fleetRepository = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(
    (value) =>
      /^[\w.-]+(?::\d+)?\/[\w./~*-]+$/.test(value) || !repositoryProblem(value),
    "Use a repository address without credentials, query or fragment.",
  );

// What a fleet of machines behind one runner takes: the agents it runs and
// the repositories it works in, with why an agent cannot start there now.
// Work it does not offer stays queued instead of failing there. An ordinary
// runner reports none and takes everything its harnesses run.
export const fleetReport = z.object({
  // Where the fleet is managed.
  url: z
    .url({ protocol: /^https?$/ })
    .max(500)
    .refine(
      (url) => !repositoryProblem(url),
      "Use a fleet address without credentials, query or fragment.",
    ),
  // What its organization requires before a merge. Lictory merges what the
  // fleet's sessions make, so it applies the first two to every merge and
  // the others to Autopilot's (`fleetRequires`).
  rules: z.object({
    approval: z.boolean(),
    fourEyes: z.boolean(),
    checks: z.boolean(),
    protectedPaths: z.boolean(),
    // Which checks: without their names nothing here can prove them.
    requiredChecks: z.array(z.string().min(1).max(200)).max(50).optional(),
  }),
  agents: z
    .array(
      z.object({
        // Stable: an agent here points at exactly one (`fleetAgentId`).
        id: z.string().min(1).max(160),
        name: z.string().min(1).max(80),
        // For people to read. Which harness and model run is the fleet's.
        harness: z.string().min(1).max(80),
        model: z.string().min(1).max(200).nullable(),
        // How long one session may work.
        minutes: z.number().int().positive(),
        // Why it can start nowhere now.
        wait: workWait.nullable(),
      }),
    )
    .max(100),
  // Addresses, `host/owner/*` for every repository below it, and null for
  // sessions without one, with the agents (by id) that wait there.
  repositories: z
    .array(
      z.object({
        url: fleetRepository.nullable(),
        waits: z.record(z.string().max(160), workWait),
      }),
    )
    .max(500),
});
export type FleetReport = z.infer<typeof fleetReport>;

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

export const registerRequest = machineReport.extend({
  token: z.string().min(1).max(200),
  name: z.string().trim().min(1).max(80),
});
export const registerResponse = z.object({
  runnerId: z.string(),
  organizationId: z.string(),
  organizationName: z.string().optional(),
  name: z.string(),
  personal: z.boolean(),
  credential: z.string(),
});
// Whose token it is, before it is spent: a fleet shows it to the person who
// connects, and a refusal leaves no runner behind.
export const registrationRequest = registerRequest.pick({ token: true });
export const registrationResponse = z.object({
  organizationId: z.string(),
  organizationName: z.string(),
  personal: z.boolean(),
  // Those linked to a project. Empty for a personal runner's token.
  repositories: z.array(
    z.object({ url: z.string(), baseBranch: z.string().nullable() }),
  ),
});

export const heartbeatRequest = machineReport.extend({
  // Sessions the runner holds; their leases are renewed. More than its slots:
  // those that wait for a person take none.
  sessions: z
    .array(z.object({ sessionId: z.string(), leaseToken: z.string() }))
    .max(256),
  // The last problem the runner met while it runs (the server unreachable,
  // asking for work refused), with when, so the runner's page can say why
  // it went offline or what failed, not only that it did. Optional: older
  // runners do not send it. Null once the runner started and met none.
  lastError: z
    .object({
      message: z.string().max(1000),
      at: z.string().datetime(),
    })
    .nullable()
    .optional(),
  fleet: fleetReport.optional(),
});
export const heartbeatResponse = z.object({
  serverTime: z.string(),
  requestsPerSecond: z.number().int().positive().optional(),
  leases: z.array(
    z.object({
      sessionId: z.string(),
      held: z.boolean(),
      status: z.string().nullable(),
      leaseExpiresAt: z.string().nullable(),
    }),
  ),
});

export const claimRequest = z.object({
  wait: z.number().int().min(0).max(MAX_POLL_SECONDS).default(MAX_POLL_SECONDS),
});

export const assignment = z.object({
  sessionId: z.string(),
  leaseToken: z.string(),
  leaseExpiresAt: z.string(),
  attempt: z.number().int(),
  organizationId: z.string(),
  title: z.string(),
  prompt: z.string(),
  // How an agent works in a session (factory/instructions.ts), for runners
  // that do not bundle it. `agent.instructions` is part of it.
  guidance: z.string().optional(),
  // The session only reads: what it changes is never pushed. A review.
  readOnly: z.boolean().optional(),
  agent: z.object({
    id: z.string(),
    name: z.string(),
    handle: z.string(),
    // Null for a fleet's agent, which `fleetAgentId` names.
    harness: z.enum(harnessIds).nullable(),
    model: z.string().nullable(),
    fleetAgentId: z.string().nullable().optional(),
    instructions: z.string(),
    access: z.enum(["read", "write"]),
  }),
  requestedBy: z.object({ id: z.string(), name: z.string() }),
  workItem: z
    .object({ id: z.string(), key: z.string(), title: z.string() })
    .nullable(),
  repository: z
    .object({
      url: z.string().nullable(),
      baseBranch: z.string().nullable(),
      branch: z.string(),
    })
    .nullable(),
  // A session-scoped Lictory access token for Lictory's MCP tools; it acts
  // as the agent and stops working when the session ends.
  lictory: z.object({ url: z.string(), mcpUrl: z.string(), token: z.string() }),
  // The session's page, so the runner's log links to it (absent from older
  // servers).
  sessionUrl: z.string().optional(),
  // Steering inputs after this sequence belong to this attempt.
  inputCursor: z.number().int().nonnegative(),
  // Lictory Intelligence is available to the built-in harness.
  modelProxy: z.boolean(),
});
export type Assignment = z.infer<typeof assignment>;

const leased = z.object({ leaseToken: z.string().min(1).max(200) });

export const startRequest = leased;
// A runner that cannot run the session now, or is shutting down, hands it
// back with its run's usage. The reason is shown on the queued session.
export const releaseRequest = leased.extend({
  reason: workWait.optional(),
  usage: sessionUsage.optional(),
});

// This becomes a public link in the session. Never carry credentials,
// query parameters or fragments into a projection.
export const runnerJobUrl = z
  .url()
  .max(2048)
  .refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return (
      value === url.origin + url.pathname &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) &&
      /^\/jobs\/[a-zA-Z0-9_-]+$/.test(url.pathname)
    );
  });
export const eventsRequest = leased.extend({
  jobUrl: runnerJobUrl.optional(),
  events: z.array(z.unknown()).min(1).max(limits.batchEvents),
  // The run's usage so far, when its harness reports it (optional: older
  // runners do not send it).
  usage: sessionUsage.optional(),
});
export const eventsResponse = z.object({
  // The runner sequence the server has stored; resend anything after it.
  acked: z.number().int().nonnegative(),
  status: z.string(),
});

export const inputKinds = [
  "message",
  "interrupt",
  "cancel",
  "approval_answer",
] as const;
export type InputKind = (typeof inputKinds)[number];
export const sessionInput = z.object({
  seq: z.number().int(),
  kind: z.enum(inputKinds),
  at: z.string(),
  data: z.record(z.string(), z.unknown()),
});
export type SessionInput = z.infer<typeof sessionInput>;
export const inputsResponse = z.object({
  status: z.string(),
  // The agent waits for a person's answer to a request (absent from older
  // servers): one the agent raised through Lictory (askPerson) keeps the
  // harness waiting after its turn ends.
  waitingOnAnswer: z.boolean().optional(),
  inputs: z.array(sessionInput),
});

export const pushedSha = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i);
export const completeRequest = leased.extend({
  outcome: z.enum(["completed", "failed"]),
  summary: z.string().max(limits.text).optional(),
  error: z.string().max(4000).optional(),
  branch: z.string().max(250).optional(),
  headSha: pushedSha.optional(),
  // Events the runner wrote, so the server knows none are missing.
  lastSeq: z.number().int().nonnegative(),
  // What the run consumed, when its harness reports it.
  usage: sessionUsage.optional(),
});

export const workspaceResponse = z.object({
  repository: z
    .object({
      url: z.string(),
      baseBranch: z.string().nullable(),
      branch: z.string(),
      // Short-lived credentials for this repository only, when the code
      // host integration brokers them. Never stored by the runner.
      auth: z
        .object({
          username: z.string(),
          password: z.string(),
          expiresAt: z.string().nullable(),
        })
        .nullable(),
    })
    .nullable(),
});
export type WorkspaceResponse = z.infer<typeof workspaceResponse>;

export const modelRequest = leased.extend({
  // LanguageModel call options (prompt, tools, settings) without the abort
  // signal or headers, as the AI SDK passes them to `doStream`.
  call: z.record(z.string(), z.unknown()),
});

// The error shape every protocol endpoint answers with.
export type ProtocolError = {
  error: {
    category: string;
    message: string;
    // lease_lost, sequence_gap, rate_limited, revoked, invalid_state…
    kind?: string;
    acked?: number;
  };
};
