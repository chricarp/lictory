import {
  codingToolIds,
  type CodingTool,
} from "@lictory/machine-protocol/profiles";
import type { PlanLimits } from "@lictory/machine-protocol/sign-ins";

// What the Usage page and `getUsage` say
// (docs/internals/models-and-money.md#usage).

export const usageWindows = ["24h", "7d", "30d", "90d"] as const;
export type UsageWindow = (typeof usageWindows)[number];
export const usageWindowDays = { "7d": 7, "30d": 30, "90d": 90 } as const;

export const usageGroups = [
  "purpose",
  "day",
  "project",
  "team",
  "agent",
  "person",
  "tool",
  "model",
  "source",
  "session",
  "task",
] as const;
export type UsageGroup = (typeof usageGroups)[number];

// Whose requests they were. `lictory`: Litto, reviews, summaries and the
// agents Lictory runs itself, which a row or bucket calls null.
export const usageTools = [...codingToolIds, "lictory"] as const;
export type UsageTool = (typeof usageTools)[number];

export type UsageSums = {
  // All input, with what was read from and written to a cache.
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  // At API prices, what is known. Null: nothing is. `unpriced` counts the
  // calls it leaves out.
  costUsd: number | null;
  // Parts of the cost. The rest of it is fresh input.
  cacheReadUsd: number;
  cacheWriteUsd: number;
  outputUsd: number;
  // What the cache saved. Not part of the cost.
  cacheSavedUsd: number;
  calls: number;
  unpriced: number;
  // Calls that broke off before the provider said what they used.
  estimated: number;
};
export type UsageRow = UsageSums & { key: string | null; label: string | null };
export type Usage = {
  from: string;
  to: string;
  group: UsageGroup;
  // False: the reader's own work, agents and teams only.
  everyone: boolean;
  rows: UsageRow[];
  total: UsageSums;
};

// One coding tool's use of one model in one hour or day.
export type UsageBucket = UsageSums & {
  // The hour as an ISO time, or the day. UTC.
  at: string;
  // Null: Lictory itself (Litto, reviews, summaries, agents it hosts).
  tool: CodingTool | null;
  // True: on the tool's own sign-in, past Lictory's keys.
  plan: boolean;
  model: string | null;
};
export type UsageReport = {
  window: UsageWindow;
  // Every hour or day of the window, in order, also those without use.
  periods: string[];
  everyone: boolean;
  buckets: UsageBucket[];
  sessions: {
    total: number;
    byTool: { tool: CodingTool | null; count: number }[];
  };
};

// How much of each coding plan is used, as its vendor counts it.
export type PlanUsage = {
  id: string;
  name: string;
  tool: CodingTool;
  // The reader's own plan, not the organization's.
  personal: boolean;
  // One for each account that is signed in, by its newest reading.
  accounts: {
    // Only for whoever manages the plan.
    account: string | null;
    // Null: the tool has not said.
    limits: PlanLimits | null;
  }[];
};
