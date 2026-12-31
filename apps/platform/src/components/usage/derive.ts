import type {
  UsageBucket,
  UsageReport,
  UsageSums,
  UsageTool,
} from "@lictory/core/contracts/usage";
import { usageTools } from "@lictory/core/contracts/usage";

// What the Usage page adds up from a report, apart from how it looks.

export type Metric = "cost" | "tokens";

export type Figures = {
  tokens: number;
  input: number;
  cached: number;
  written: number;
  output: number;
  // Known prices only. `unpriced` counts the calls it leaves out.
  cost: number;
  calls: number;
  unpriced: number;
  estimated: number;
  // Parts of the cost. `other` is a cost whose parts nobody reported.
  inputCost: number;
  readCost: number;
  writeCost: number;
  outputCost: number;
  otherCost: number;
  saved: number;
};

const nothing: Figures = {
  tokens: 0,
  input: 0,
  cached: 0,
  written: 0,
  output: 0,
  cost: 0,
  calls: 0,
  unpriced: 0,
  estimated: 0,
  inputCost: 0,
  readCost: 0,
  writeCost: 0,
  outputCost: 0,
  otherCost: 0,
  saved: 0,
};

export function figuresOf(rows: Iterable<UsageSums>): Figures {
  const f = { ...nothing };
  for (const r of rows) {
    const cost = r.costUsd ?? 0;
    f.tokens += r.inputTokens + r.outputTokens;
    f.input += r.inputTokens;
    f.cached += r.cachedInputTokens;
    f.written += r.cacheWriteTokens;
    f.output += r.outputTokens;
    f.cost += cost;
    f.calls += r.calls;
    f.unpriced += r.unpriced;
    f.estimated += r.estimated;
    f.readCost += r.cacheReadUsd;
    f.writeCost += r.cacheWriteUsd;
    f.outputCost += r.outputUsd;
    f.saved += r.cacheSavedUsd;
    const rest = Math.max(
      0,
      cost - r.cacheReadUsd - r.cacheWriteUsd - r.outputUsd,
    );
    if (r.outputTokens && !r.outputUsd) f.otherCost += rest;
    else f.inputCost += rest;
  }
  return f;
}

// Nothing of it has a known price, so its cost is not zero but unknown.
export const priceUnknown = (f: Figures) =>
  f.calls > 0 && f.unpriced >= f.calls;
export const valueOf = (f: Figures, metric: Metric) =>
  metric === "cost" ? f.cost : f.tokens;

export const seriesOf = (bucket: Pick<UsageBucket, "tool">): UsageTool =>
  bucket.tool ?? "lictory";

function groupBy<K>(rows: readonly UsageBucket[], key: (b: UsageBucket) => K) {
  const groups = new Map<K, UsageBucket[]>();
  for (const row of rows) {
    const k = key(row);
    const group = groups.get(k);
    if (group) group.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

export type Series = { tool: UsageTool; figures: Figures; sessions: number };
export type Period = {
  at: string;
  figures: Figures;
  byTool: ReadonlyMap<UsageTool, Figures>;
};
export type Model = {
  key: string;
  tool: UsageTool;
  model: string | null;
  figures: Figures;
};

export function summarize(
  report: Pick<UsageReport, "periods" | "buckets" | "sessions">,
) {
  const { buckets } = report;
  const byTool = groupBy(buckets, seriesOf);
  // In a fixed order: a tool keeps its place and its color.
  const series: Series[] = usageTools.flatMap((tool) => {
    const own = byTool.get(tool);
    return own
      ? [
          {
            tool,
            figures: figuresOf(own),
            sessions:
              report.sessions.byTool.find((s) => seriesOf(s) === tool)?.count ??
              0,
          },
        ]
      : [];
  });
  const byPeriod = groupBy(buckets, (b) => b.at);
  const periods: Period[] = report.periods.map((at) => {
    const own = byPeriod.get(at) ?? [];
    return {
      at,
      figures: figuresOf(own),
      byTool: new Map(
        [...groupBy(own, seriesOf)].map(([tool, rows]) => [
          tool,
          figuresOf(rows),
        ]),
      ),
    };
  });
  const models: Model[] = [
    ...groupBy(buckets, (b) => seriesOf(b) + ":" + (b.model ?? "")),
  ].map(([key, rows]) => ({
    key,
    tool: seriesOf(rows[0]!),
    model: rows[0]!.model,
    figures: figuresOf(rows),
  }));
  return {
    total: figuresOf(buckets),
    keys: figuresOf(buckets.filter((b) => !b.plan)),
    plans: figuresOf(buckets.filter((b) => b.plan)),
    series,
    periods,
    models,
  };
}
export type Summary = ReturnType<typeof summarize>;

export const ranked = <T extends { figures: Figures }>(
  rows: readonly T[],
  metric: Metric,
): T[] =>
  [...rows].sort(
    (a, b) =>
      valueOf(b.figures, metric) - valueOf(a.figures, metric) ||
      b.figures.tokens - a.figures.tokens,
  );
