import { useState } from "react";
import { cn } from "@lictory/core/lib/utils";
import type {
  Usage,
  UsageGroup,
  UsageReport,
  UsageTool,
} from "@lictory/core/contracts/usage";
import { sessionTitle } from "@lictory/core/factory/entities";
import { msg, tr, trc, type Message } from "@lictory/core/i18n/text";
import { Segmented, SegmentedItem } from "@lictory/ui/segmented";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  QueryState,
  useSettingsQuery,
} from "@lictory/platform/components/settings/factory-fields";
import {
  figuresOf,
  priceUnknown,
  ranked,
  valueOf,
  type Figures,
  type Metric,
  type Model,
  type Summary,
} from "@lictory/platform/components/usage/derive";
import {
  amountOf,
  dollars,
  isHour,
  modelLabel,
  percent,
  periodLabel,
  tokens,
  toolColor,
  toolLabel,
} from "@lictory/platform/components/usage/format";
import { ModelDialog } from "@lictory/platform/components/usage/model-dialog";
import { Dot } from "@lictory/platform/components/usage/usage-chart";

export const breakdowns = [
  "model",
  "time",
  "team",
  "project",
  "person",
  "agent",
  "task",
  "purpose",
] as const;
export type Breakdown = (typeof breakdowns)[number];

const purposes: Record<string, Message> = {
  machine: msg("Agents on machines"),
  hosted: msg("Agents in Lictory"),
  litto: msg("Litto"),
  analysis: msg("Reviews and proposals"),
  summary: msg("Summaries"),
  legacy: msg("Earlier session reports"),
};

type Row = { key: string; label: string; figures: Figures; tool?: UsageTool };

function rowLabel(
  by: UsageGroup,
  { key, label }: Usage["rows"][number],
  everyone: boolean,
) {
  switch (by) {
    case "purpose":
      return tr(purposes[key ?? ""] ?? msg("Purpose unknown"));
    case "task":
      return key
        ? sessionTitle(label ?? tr("Removed task"))
        : tr("Not part of a task");
    case "project":
      return label ?? tr("No project");
    case "team":
      return label ?? (key ? tr("Removed team") : tr("No team"));
    case "agent":
      return label ?? (key ? tr("Former agent") : tr("No agent"));
    case "person":
      return (
        label ??
        (key
          ? tr("Former member")
          : everyone
            ? tr("No person recorded")
            : tr("Teammates"))
      );
    default:
      return label ?? key ?? "";
  }
}

export function UsageBreakdown({
  by,
  onChange,
  report,
  summary,
  metric,
  scope,
}: {
  by: Breakdown;
  onChange: (by: Breakdown) => void;
  report: UsageReport;
  summary: Summary;
  metric: Metric;
  scope: Record<string, string | undefined>;
}) {
  const { organization } = useWorkspace();
  const { factory } = organization.parts;
  const [open, setOpen] = useState<Model | null>(null);
  const hour = isHour(report.periods[0] ?? "");
  const labels: Record<Breakdown, string> = {
    model: tr("Model"),
    time: hour ? tr("Hour") : tr("Day"),
    team: tr("Team"),
    project: tr("Project"),
    person: tr("Person"),
    agent: tr("Agent"),
    task: tr("Task"),
    purpose: tr("Purpose"),
  };
  const grouped = by !== "model" && by !== "time";
  // Read again with the report, so the two agree.
  const query = useSettingsQuery<Usage>(
    "getUsage",
    { ...scope, window: report.window, group: grouped ? by : undefined },
    grouped,
    report,
  );
  const rows: Row[] | undefined = grouped
    ? query.data?.rows.map((r) => ({
        key: r.key ?? "",
        label: rowLabel(by, r, report.everyone),
        figures: figuresOf([r]),
      }))
    : summary.models.map((m) => ({ ...m, label: modelLabel(m.model) }));
  return (
    <section className="flex flex-col gap-3 border-t border-foreground/24 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 className="type-section">{tr("Breakdown")}</h2>
        <Segmented
          aria-label={tr("Break usage down by")}
          className="max-sm:grid max-sm:w-full max-sm:grid-cols-4"
          value={by}
          onValueChange={onChange}
        >
          {breakdowns
            .filter((b) => factory || b !== "agent")
            .map((b) => (
              <SegmentedItem key={b} value={b}>
                {labels[b]}
              </SegmentedItem>
            ))}
        </Segmented>
      </div>
      {by === "time" ? (
        <TimeTable summary={summary} metric={metric} label={labels.time} />
      ) : rows ? (
        <RankedTable
          rows={ranked(rows, metric)}
          metric={metric}
          label={labels[by]}
          open={
            grouped
              ? undefined
              : (key) =>
                  setOpen(summary.models.find((m) => m.key === key) ?? null)
          }
        />
      ) : (
        <QueryState query={query} label={tr("Loading usage")} />
      )}
      {by === "task" && (rows?.length ?? 0) >= 200 && (
        <p className="text-xs text-muted-foreground">
          {tr("The 200 tasks that cost most.")}
        </p>
      )}
      {open && (
        <ModelDialog
          model={open}
          report={report}
          metric={metric}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

const head = "py-2 text-xs font-normal text-muted-foreground";

function RankedTable({
  rows,
  metric,
  label,
  open,
}: {
  rows: readonly Row[];
  metric: Metric;
  label: string;
  open?: (key: string) => void;
}) {
  const peak = Math.max(0, ...rows.map((r) => valueOf(r.figures, metric)));
  const total = rows.reduce((sum, r) => sum + valueOf(r.figures, metric), 0);
  return (
    <table className="w-full text-[13px] tabular-nums">
      <thead>
        <tr className="border-b text-right">
          <th scope="col" className={cn(head, "pr-3 text-left")}>
            #
          </th>
          <th scope="col" className={cn(head, "text-left")}>
            {label}
          </th>
          <th scope="col" className={cn(head, "pl-4")}>
            {tr("Cost")}
          </th>
          <th scope="col" className={cn(head, "pl-6 max-sm:hidden")}>
            {trc("percentage", "Share")}
          </th>
          <th scope="col" className={cn(head, "pl-4 sm:pl-6")}>
            {tr("Tokens")}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ key, label: name, figures, tool }, i) => {
          const value = valueOf(figures, metric);
          const unknown = priceUnknown(figures);
          return (
            <tr
              key={key}
              className={cn(
                "border-b border-border/70 text-right text-muted-foreground",
                open &&
                  "relative hover:bg-muted/50 has-focus-visible:bg-muted/50",
              )}
            >
              <td className="py-2 pr-3 text-left text-xs">{i + 1}</td>
              <td className="w-full py-2 text-left wrap-anywhere text-foreground">
                <span className="flex items-center gap-2">
                  {tool && <Dot tool={tool} />}
                  {open ? (
                    <button
                      type="button"
                      onClick={() => open(key)}
                      className="rounded-sm text-left focus-ring outline-none after:absolute after:inset-0"
                    >
                      {name}
                    </button>
                  ) : (
                    <span>{name}</span>
                  )}
                  {tool && (
                    <span className="text-xs text-muted-foreground">
                      {toolLabel(tool)}
                    </span>
                  )}
                </span>
                {value > 0 && (
                  <span aria-hidden className="mt-1.5 block h-0.5 max-w-48">
                    <span
                      className="block h-full rounded-full"
                      style={{
                        width: `max(0.5rem, ${(value / peak) * 100}%)`,
                        backgroundColor: tool
                          ? toolColor(tool)
                          : "var(--brand)",
                      }}
                    />
                  </span>
                )}
              </td>
              <td className="py-2 pl-4 whitespace-nowrap text-foreground">
                {unknown ? (
                  <span className="text-muted-foreground">
                    {tr("Unpriced")}
                  </span>
                ) : (
                  dollars(figures.cost)
                )}
              </td>
              <td className="py-2 pl-6 max-sm:hidden">
                {total > 0 && !(metric === "cost" && unknown)
                  ? percent(value / total)
                  : ""}
              </td>
              <td className="py-2 pl-4 whitespace-nowrap sm:pl-6">
                {tokens(figures.tokens)}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// The newest first, a column for every tool.
function TimeTable({
  summary: { periods, series },
  metric,
  label,
}: {
  summary: Summary;
  metric: Metric;
  label: string;
}) {
  const format = amountOf(metric);
  return (
    <div className="overflow-x-auto focus-ring-inset outline-none">
      <table className="w-full text-[13px] whitespace-nowrap tabular-nums">
        <thead>
          <tr className="border-b text-right">
            <th scope="col" className={cn(head, "w-2/5 text-left")}>
              {label}
            </th>
            {series.map(({ tool }) => (
              <th key={tool} scope="col" className={cn(head, "pl-4")}>
                {toolLabel(tool)}
              </th>
            ))}
            <th scope="col" className={cn(head, "pl-4")}>
              {tr("Total")}
            </th>
            {metric === "cost" && (
              <th scope="col" className={cn(head, "pl-4")}>
                {tr("Tokens")}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {periods.toReversed().map((p) => (
            <tr
              key={p.at}
              className="border-b border-border/70 text-right text-muted-foreground"
            >
              <th
                scope="row"
                className="py-2 text-left font-normal text-foreground"
              >
                {periodLabel(p.at, true)}
              </th>
              {series.map(({ tool }) => {
                const own = p.byTool.get(tool);
                return (
                  <td key={tool} className="py-2 pl-4">
                    {format(own ? valueOf(own, metric) : 0)}
                  </td>
                );
              })}
              <td className="py-2 pl-4 text-foreground">
                {format(valueOf(p.figures, metric))}
              </td>
              {metric === "cost" && (
                <td className="py-2 pl-4">{tokens(p.figures.tokens)}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
