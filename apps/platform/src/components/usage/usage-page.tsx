import { useMemo, useState } from "react";
import { ChartColumn, Info, RefreshCw } from "lucide-react";
import { cn } from "@lictory/core/lib/utils";
import {
  usageTools,
  usageWindows,
  type PlanUsage,
  type UsageReport,
  type UsageWindow,
} from "@lictory/core/contracts/usage";
import { tr, trc } from "@lictory/core/i18n/text";
import { Button } from "@lictory/ui/button";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Popover } from "@lictory/ui/popover";
import { EmptyState } from "@lictory/ui/primitives";
import { Segmented, SegmentedItem } from "@lictory/ui/segmented";
import { Bone } from "@lictory/ui/skeleton";
import { readChoice, useListParams } from "@lictory/platform/lib/list-params";
import {
  QueryState,
  useSettingsQuery,
} from "@lictory/platform/components/settings/factory-fields";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  breakdowns,
  UsageBreakdown,
  type Breakdown,
} from "@lictory/platform/components/usage/breakdown";
import { PlanLimitsView } from "@lictory/platform/components/usage/limits";
import {
  priceUnknown,
  ranked,
  summarize,
  type Metric,
  type Summary,
} from "@lictory/platform/components/usage/derive";
import {
  count,
  dollars,
  percent,
  periodLabel,
  tokens,
  toolLabel,
} from "@lictory/platform/components/usage/format";
import { Shares, Stat } from "@lictory/platform/components/usage/shares";
import {
  Dot,
  UsageChart,
} from "@lictory/platform/components/usage/usage-chart";

// /$org/usage: what models and coding plans were used, after T3 Code's usage
// page. It only shows: nothing here holds work back
// (docs/internals/models-and-money.md#usage).

const views = ["cost", "tokens", "limits"] as const;
type View = (typeof views)[number];
const defaultWindow: UsageWindow = "30d";
const column = "mx-auto w-full max-w-5xl";

export function UsagePage() {
  // Nothing read for one organization stays when the person opens another.
  const { organization } = useWorkspace();
  return <Page key={organization.id} />;
}

function Page() {
  const { organization, projects, directory } = useWorkspace();
  const { factory } = organization.parts;
  // The choices live in the address: a view of usage can be sent to someone.
  const [params, setParams] = useListParams();
  const chosen = readChoice(params, "metric", views);
  const view: View = chosen === "limits" && !factory ? "cost" : chosen;
  const by = readChoice(params, "by", breakdowns);
  const asked = params.get("period");
  const window = usageWindows.find((w) => w === asked) ?? defaultWindow;
  const open = projects.filter((p) => !p.archivedAt);
  const project = open.find((p) => p.id === params.get("project"));
  const teams = directory.teams.filter((t) =>
    project
      ? t.projectId === project.id
      : open.some((p) => p.id === t.projectId),
  );
  const team = teams.find((t) => t.id === params.get("team"));
  const tool = factory
    ? usageTools.find((t) => t === params.get("tool"))
    : undefined;
  const scope = { projectId: project?.id, teamId: team?.id, tool };
  const query = useSettingsQuery<UsageReport>(
    "getUsageReport",
    { ...scope, window },
    view !== "limits",
  );
  const plans = useSettingsQuery<{ plans: PlanUsage[] }>(
    "getPlanLimits",
    {},
    view === "limits",
  );
  const active = view === "limits" ? plans : query;
  // The last figures stay, faded, while the next ones load.
  const [kept, setKept] = useState<UsageReport>();
  if (query.data && query.data !== kept) setKept(query.data);
  const report = query.data ?? kept;
  const summary = useMemo(() => report && summarize(report), [report]);
  const windowLabels: Record<UsageWindow, string> = {
    "24h": tr("24 hours"),
    "7d": tr("7 days"),
    "30d": tr("30 days"),
    "90d": tr("90 days"),
  };
  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={tr("Usage")}
        icon={<ChartColumn />}
        actions={
          <Button
            variant="ghost"
            size="icon"
            aria-label={tr("Refresh usage")}
            aria-busy={active.pending}
            onClick={active.reload}
          >
            <RefreshCw
              aria-hidden
              className={cn(
                "size-3.5",
                active.pending && "motion-safe:animate-spin",
              )}
            />
          </Button>
        }
      />
      <div className="border-b">
        <div
          className={cn(column, "flex flex-wrap items-center gap-2 px-4 py-2")}
        >
          <Segmented
            aria-label={tr("Show")}
            value={view}
            onValueChange={(next: View) =>
              setParams({ metric: next === "cost" ? undefined : next })
            }
          >
            <SegmentedItem value="cost">{tr("Cost")}</SegmentedItem>
            <SegmentedItem value="tokens">{tr("Tokens")}</SegmentedItem>
            {factory && (
              <SegmentedItem value="limits">{tr("Limits")}</SegmentedItem>
            )}
          </Segmented>
          {view !== "limits" && (
            <Segmented
              aria-label={tr("Period")}
              value={window}
              onValueChange={(next: UsageWindow) =>
                setParams({ period: next === defaultWindow ? undefined : next })
              }
            >
              {usageWindows.map((w) => (
                <SegmentedItem key={w} value={w}>
                  {windowLabels[w]}
                </SegmentedItem>
              ))}
            </Segmented>
          )}
          <span className="flex flex-wrap gap-1.5 sm:ml-auto">
            {view !== "limits" && open.length > 1 && (
              <DropdownSelect
                aria-label={tr("Project")}
                size="sm"
                value={project?.id ?? ""}
                placeholder={tr("All projects")}
                onValueChange={(id) =>
                  setParams({
                    project: id,
                    ...(team && team.projectId !== id && id && { team: "" }),
                  })
                }
              >
                <DropdownSelectOption value="">
                  {tr("All projects")}
                </DropdownSelectOption>
                {open.map((p) => (
                  <DropdownSelectOption key={p.id} value={p.id}>
                    {p.name}
                  </DropdownSelectOption>
                ))}
              </DropdownSelect>
            )}
            {view !== "limits" && teams.length > 0 && (
              <DropdownSelect
                aria-label={tr("Team")}
                size="sm"
                value={team?.id ?? ""}
                placeholder={tr("All teams")}
                onValueChange={(id) => setParams({ team: id })}
              >
                <DropdownSelectOption value="">
                  {tr("All teams")}
                </DropdownSelectOption>
                {teams.map((t) => (
                  <DropdownSelectOption key={t.id} value={t.id}>
                    {project || open.length === 1
                      ? t.name
                      : `${t.name} · ${open.find((p) => p.id === t.projectId)!.name}`}
                  </DropdownSelectOption>
                ))}
              </DropdownSelect>
            )}
            {factory && (
              <DropdownSelect
                aria-label={tr("Coding tool")}
                size="sm"
                value={tool ?? ""}
                placeholder={tr("All tools")}
                onValueChange={(id) => setParams({ tool: id })}
              >
                <DropdownSelectOption value="">
                  {tr("All tools")}
                </DropdownSelectOption>
                {usageTools.map((t) => (
                  <DropdownSelectOption key={t} value={t}>
                    {toolLabel(t)}
                  </DropdownSelectOption>
                ))}
              </DropdownSelect>
            )}
          </span>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn(column, "px-4 py-6")}>
          {view === "limits" ? (
            plans.data ? (
              <PlanLimitsView plans={plans.data.plans} tool={tool} />
            ) : (
              <QueryState query={plans} label={tr("Loading limits")} />
            )
          ) : query.error ? (
            <QueryState query={query} />
          ) : !report || !summary ? (
            <UsageSkeleton />
          ) : (
            <div
              aria-busy={!query.data}
              className={cn(
                "flex flex-col gap-8 transition-opacity",
                !query.data && "opacity-50 delay-150",
              )}
            >
              {summary.total.calls === 0 ? (
                <EmptyState title={tr("No usage in this period")}>
                  {tr(
                    "Work by agents, Litto and reviews is counted here as it happens.",
                  )}
                </EmptyState>
              ) : (
                <Overview
                  report={report}
                  summary={summary}
                  metric={view}
                  by={by}
                  setBy={(next) =>
                    setParams({ by: next === "model" ? undefined : next })
                  }
                  scope={scope}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Overview({
  report,
  summary,
  metric,
  by,
  setBy,
  scope,
}: {
  report: UsageReport;
  summary: Summary;
  metric: Metric;
  by: Breakdown;
  setBy: (by: Breakdown) => void;
  scope: Record<string, string | undefined>;
}) {
  const { organization } = useWorkspace();
  const { total, series } = summary;
  const cost = metric === "cost";
  const sessions = (n: number) =>
    tr(
      { one: "{sessions} session", other: "{sessions} sessions" },
      { count: n, sessions: count(n) },
    );
  const from = periodLabel(report.periods[0]!, true);
  const to = periodLabel(report.periods.at(-1)!, true);
  return (
    <>
      <section
        aria-label={tr("Overview")}
        className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]"
      >
        <div className="flex min-w-0 flex-col gap-5">
          <div className="flex flex-col gap-1">
            <p
              data-usage-total
              className="font-display text-4xl font-semibold tracking-tight tabular-nums"
            >
              {cost
                ? priceUnknown(total)
                  ? tr("Unpriced")
                  : dollars(total.cost)
                : tokens(total.tokens)}
            </p>
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              {[
                report.sessions.total > 0 && sessions(report.sessions.total),
                cost && tr("API estimate"),
              ]
                .filter(Boolean)
                .join(" · ")}
              {cost && <Estimate summary={summary} />}
            </div>
            <p className="text-xs text-muted-foreground">
              {report.window === "24h"
                ? tr("{from} to {to}", { from, to })
                : tr("{from} to {to}, UTC", { from, to })}
            </p>
            {!report.everyone && (
              <p className="text-xs text-muted-foreground">
                {organization.parts.factory
                  ? tr("You, your agents and your teams")
                  : tr("You and your teams")}
              </p>
            )}
          </div>
          <ul className="flex flex-col gap-4">
            {ranked(series, metric).map(({ tool, figures, sessions: n }) => {
              const all = cost ? total.cost : total.tokens;
              const share = percent(
                all ? (cost ? figures.cost : figures.tokens) / all : 0,
              );
              return (
                <li key={tool} className="flex flex-col gap-0.5">
                  <div className="flex items-baseline justify-between gap-4 text-[13px]">
                    <span className="flex min-w-0 items-center gap-2">
                      <Dot tool={tool} />
                      <span className="truncate">{toolLabel(tool)}</span>
                      {n > 0 && (
                        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                          {sessions(n)}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 font-medium tabular-nums">
                      {!cost
                        ? tokens(figures.tokens)
                        : priceUnknown(figures)
                          ? tr("Unpriced")
                          : dollars(figures.cost)}
                    </span>
                  </div>
                  <p className="pl-4 text-xs text-muted-foreground tabular-nums">
                    {cost
                      ? tr("{share} of cost · {tokens} tokens", {
                          share,
                          tokens: tokens(figures.tokens),
                        })
                      : tr("{share} of tokens · {cost}", {
                          share,
                          cost: priceUnknown(figures)
                            ? tr("Unpriced")
                            : dollars(figures.cost),
                        })}
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
        <UsageChart
          periods={summary.periods}
          tools={series.map((s) => s.tool)}
          metric={metric}
        />
      </section>
      <section className="flex flex-col gap-3 border-t border-foreground/24 pt-3">
        <h2 className="type-section">{tr("Totals")}</h2>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-5">
          <Stat label={tr("Processed tokens")}>{tokens(total.tokens)}</Stat>
          <Stat label={tr("Cached input")}>{tokens(total.cached)}</Stat>
          <Stat label={tr("Uncached input")}>
            {tokens(total.input - total.cached)}
          </Stat>
          <Stat label={trc("tokens", "Output")}>{tokens(total.output)}</Stat>
          <Stat label={tr("Cache savings")}>
            {priceUnknown(total) ? "–" : dollars(total.saved)}
          </Stat>
        </dl>
        <div className="grid gap-x-12 gap-y-6 pt-3 lg:grid-cols-2">
          <Shares summary={summary} show={metric} />
          {cost && <Shares summary={summary} show="payment" />}
        </div>
      </section>
      <UsageBreakdown
        by={by}
        onChange={setBy}
        report={report}
        summary={summary}
        metric={metric}
        scope={scope}
      />
    </>
  );
}

function Estimate({ summary: { total } }: { summary: Summary }) {
  return (
    <Popover
      width={280}
      trigger={(props) => (
        <button
          type="button"
          {...props}
          aria-label={tr("About this estimate")}
          className="-m-1 rounded-sm p-1 focus-ring outline-none hover:text-foreground"
        >
          <Info aria-hidden className="size-3" />
        </button>
      )}
    >
      <div className="space-y-2 p-3 text-xs leading-5 text-muted-foreground">
        <p>
          {tr(
            "What these tokens cost at the vendors’ API prices. A coding plan bills its own price.",
          )}
        </p>
        {total.unpriced > 0 && (
          <p>
            {tr("Leaves out {share} of calls: their price is unknown.", {
              share: percent(total.unpriced / total.calls),
            })}
          </p>
        )}
        {total.estimated > 0 && (
          <p>
            {tr(
              {
                one: "Includes an estimate for {calls} interrupted call.",
                other: "Includes estimates for {calls} interrupted calls.",
              },
              { count: total.estimated, calls: count(total.estimated) },
            )}
          </p>
        )}
      </div>
    </Popover>
  );
}

function UsageSkeleton() {
  return (
    <div
      role="status"
      aria-label={tr("Loading usage")}
      className="flex flex-col gap-8"
    >
      <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
        <div className="flex flex-col gap-5">
          <Bone className="h-10 w-36" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-1.5">
              <Bone className="h-4" />
              <Bone className="h-3 w-32" />
            </div>
          ))}
        </div>
        <Bone className="h-64" />
      </div>
      <Bone className="h-24" />
      <Bone className="h-44" />
    </div>
  );
}
