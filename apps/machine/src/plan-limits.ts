import { z } from "zod";
import type {
  PlanLimits,
  PlanWindow,
} from "@lictory/machine-protocol/sign-ins";
import {
  answered,
  logins,
  place,
  taken,
  type PlanTool,
} from "@lictory/machine/logins";
import type { Sandbox } from "@lictory/machine/sandbox/sandbox";

// How much of a plan is used. The vendor's own program is asked, as T3 Code does (MIT, see
// THIRD_PARTY_NOTICES.md), and no model answers. Neither question is a documented promise: whatever
// does not look as expected is left out, and nothing depends on it.

/** The next job may wait for the sign-in meanwhile. */
const ASK_MS = 20_000;
const HOUR = 60;
const WEEK = 7 * 24 * HOUR;
const MONTH = 30 * 24 * HOUR;

const percent = (n: number) => Math.min(100, Math.max(0, n));
const moment = (at: string | number | null | undefined) => {
  const date = new Date(typeof at === "number" ? at * 1000 : (at ?? NaN));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
// oxlint-disable-next-line no-control-regex
const named = (text: string) =>
  text.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 60);
/** What one entry says, or nothing: a strange one does not cost the others. */
const each = <T>(shape: z.ZodType<T>) =>
  shape.nullish().catch(null) as z.ZodType<T | null | undefined>;

const claudeWindow = z.object({
  utilization: z.number(),
  resets_at: z.string().nullish(),
});
const claudeUsage = z.object({
  response: z.object({
    response: z.object({
      rate_limits: z.object({
        five_hour: each(claudeWindow),
        seven_day: each(claudeWindow),
        model_scoped: z
          .array(each(claudeWindow.extend({ display_name: z.string().min(1) })))
          .nullish()
          .catch(null),
        extra_usage: each(
          z.object({ is_enabled: z.literal(true), utilization: z.number() }),
        ),
      }),
    }),
  }),
});
export function claudeWindows(said: unknown): PlanWindow[] {
  const limits =
    claudeUsage.safeParse(said).data?.response.response.rate_limits;
  if (!limits) return [];
  const of = (
    kind: PlanWindow["kind"],
    minutes: number | null,
    window: z.output<typeof claudeWindow> | null | undefined,
    model: string | null = null,
  ): PlanWindow[] =>
    window
      ? [
          {
            kind,
            model,
            minutes,
            usedPercent: percent(window.utilization),
            resetsAt: moment(window.resets_at),
          },
        ]
      : [];
  return [
    ...of("session", 5 * HOUR, limits.five_hour),
    ...of("weekly", WEEK, limits.seven_day),
    ...(limits.model_scoped ?? []).flatMap((w) =>
      of("weekly", WEEK, w, w && named(w.display_name)),
    ),
    ...of("credit", null, limits.extra_usage),
  ];
}

const codexWindow = z.object({
  usedPercent: z.number(),
  resetsAt: z.number().nullish(),
  windowDurationMins: z.number().int().positive().nullish(),
});
const codexSnapshot = z.object({
  limitId: z.string().nullish(),
  planType: z.string().nullish(),
  primary: each(codexWindow),
  secondary: each(codexWindow),
  individualLimit: each(
    z.object({ remainingPercent: z.number(), resetsAt: z.number().nullish() }),
  ),
});
const codexUsage = z.object({
  result: z.object({
    rateLimits: codexSnapshot,
    rateLimitsByLimitId: z
      .object({ codex: codexSnapshot })
      .nullish()
      .catch(null),
  }),
});
export function codexWindows(said: unknown): PlanWindow[] {
  const result = codexUsage.safeParse(said).data?.result;
  if (!result) return [];
  const limits = result.rateLimitsByLimitId?.codex ?? result.rateLimits;
  // Another limit than the plan's own, for one model.
  if (limits.limitId && limits.limitId !== "codex") return [];
  const monthly = limits.planType === "free" || limits.planType === "go";
  const windows = [
    [limits.primary, monthly ? MONTH : 5 * HOUR],
    [limits.secondary, WEEK],
  ] as const;
  const own = limits.individualLimit;
  return [
    ...windows.flatMap(([window, usual]): PlanWindow[] => {
      if (!window) return [];
      const minutes = window.windowDurationMins ?? usual;
      return [
        {
          kind:
            minutes >= MONTH
              ? "monthly"
              : minutes >= WEEK
                ? "weekly"
                : "session",
          model: null,
          minutes,
          usedPercent: percent(window.usedPercent),
          resetsAt: moment(window.resetsAt),
        },
      ];
    }),
    ...(own
      ? [
          {
            kind: "credit" as const,
            model: null,
            minutes: null,
            usedPercent: percent(100 - own.remainingPercent),
            resetsAt: moment(own.resetsAt),
          },
        ]
      : []),
  ];
}

type Question = {
  argv: string[];
  lines: object[];
  windows: (said: unknown) => PlanWindow[];
};
const questions: Partial<Record<PlanTool, Question>> = {
  claude: {
    argv: [
      "claude",
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
    ],
    lines: ["initialize", "get_usage"].map((subtype, i) => ({
      type: "control_request",
      request_id: String(i + 1),
      request: { subtype },
    })),
    windows: claudeWindows,
  },
  codex: {
    argv: ["codex", "app-server"],
    lines: [
      {
        id: 1,
        method: "initialize",
        params: { clientInfo: { name: "lictory-machine", version: "1" } },
      },
      { method: "initialized" },
      { id: 2, method: "account/rateLimits/read" },
    ],
    windows: codexWindows,
  },
};

/** Null: it did not say. `login`: what to keep, which the program may have renewed meanwhile. */
export async function readLimits(
  sandbox: Sandbox,
  tool: PlanTool,
  login: string,
): Promise<{ limits: PlanLimits | null; login: string }> {
  const question = questions[tool];
  if (!question) return { limits: null, login };
  const { argv, lines, windows } = question;
  await place(sandbox, tool, login);
  const said = await answered(sandbox, argv, lines, ASK_MS).catch(() => null);
  const kept = await taken(sandbox, tool).catch(() => null);
  const found = windows(said).slice(0, 20);
  return {
    login: (kept && logins[tool].renewed(login, kept)) ?? login,
    limits: found.length
      ? { checkedAt: new Date().toISOString(), windows: found }
      : null,
  };
}
