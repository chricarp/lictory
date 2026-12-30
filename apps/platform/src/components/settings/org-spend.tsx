import { OrganizationTaskLimits } from "./task-limits";
import { useState } from "react";
import { ChartColumn, Gauge, Plus, RefreshCw } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import { sessionTitle } from "@lictory/core/factory/entities";
import type { BudgetView } from "@lictory/core/gateway/budgets";
import type { Spend, SpendSums } from "@lictory/core/gateway/usage";
import { absoluteTime } from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Segmented, SegmentedItem } from "@lictory/ui/segmented";
import { StatusChip } from "@lictory/ui/status-chip";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useFactory } from "@lictory/platform/components/factory/store";
import {
  SettingsBody,
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import {
  Choice,
  Field,
  QueryState,
  SettingsDialog,
  useSettingsQuery,
} from "./factory-fields";
import {
  intlLocale,
  msg,
  tr,
  trServer,
  type Message,
} from "@lictory/core/i18n/text";

type Group =
  "purpose" | "task" | "person" | "agent" | "model" | "project" | "day";
const groups: Record<Group, Message> = {
  purpose: msg("Purpose"),
  task: msg("Task"),
  person: msg("Person"),
  agent: msg("Agent"),
  model: msg("Model"),
  project: msg("Project"),
  day: msg("Day"),
};
const purposes: Record<string, Message> = {
  machine: msg("Agents on machines"),
  hosted: msg("Agents in Lictory"),
  litto: msg("Litto"),
  analysis: msg("Reviews and proposals"),
  summary: msg("Summaries"),
  legacy: msg("Earlier session reports"),
};
let usdFormat: Intl.NumberFormat | undefined;
const usd = (n: number) =>
  (usdFormat ??= new Intl.NumberFormat(intlLocale(), {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
  })).format(n);
const dollars = (n: number) => (n > 0 && n < 0.01 ? "< " + usd(0.01) : usd(n));
const amount = (n: number) => n.toLocaleString(intlLocale());
const tokens = (r: SpendSums) => amount(r.inputTokens + r.outputTokens);
const cost = (r: SpendSums) =>
  r.costUsd === null ? tr("Price unknown") : dollars(r.costUsd);
const dayName = (key: string) =>
  new Intl.DateTimeFormat(intlLocale(), {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(key));
const unpriced = (n: number) =>
  tr(
    { one: "{calls} unpriced call", other: "{calls} unpriced calls" },
    { count: n, calls: amount(n) },
  );

export function OrganizationSpend() {
  const { isAdmin, organization } = useWorkspace();
  const { factory } = organization.parts;
  const [group, setGroup] = useState<Group>("purpose");
  const to = new Date().toISOString().slice(0, 10);
  const range = { from: to.slice(0, 8) + "01", to };
  const daily = useSettingsQuery<Spend>("getSpend", { ...range, group: "day" });
  const totals = daily.data?.total;
  const breakdown = useSettingsQuery<Spend>(
    "getSpend",
    { ...range, group },
    group !== "day" && !!totals?.calls,
  );
  const table = group === "day" ? daily : breakdown;
  const budgets = useSettingsQuery<{ budgets: BudgetView[] }>("listBudgets");
  const [editing, setEditing] = useState<BudgetView | "add">();
  function reload() {
    daily.reload();
    breakdown.reload();
    budgets.reload();
  }
  return (
    <>
      <SettingsSection
        id="spend"
        title={tr("Spend this month")}
        icon={<ChartColumn />}
        description={
          isAdmin
            ? tr("All model use · UTC")
            : factory
              ? tr("Your requests and your agents · UTC")
              : tr("Your requests · UTC")
        }
        action={
          <Button variant="ghost" size="sm" onClick={reload}>
            <RefreshCw aria-hidden className="size-3" />
            {tr("Refresh")}
          </Button>
        }
      >
        {!daily.data || !totals ? (
          <QueryState query={daily} />
        ) : !totals.calls ? (
          <SettingsBody className="text-[13px] text-muted-foreground">
            {tr(
              "No usage yet this month. Spend appears after the first model request.",
            )}
          </SettingsBody>
        ) : (
          <>
            <SettingsBody className="space-y-3">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 tabular-nums">
                <span className="text-2xl font-semibold tracking-tight">
                  {cost(totals)}
                </span>
                <span className="text-[13px] text-muted-foreground">
                  {tr(
                    {
                      one: "{tokens} tokens · {calls} call",
                      other: "{tokens} tokens · {calls} calls",
                    },
                    {
                      tokens: tokens(totals),
                      calls: amount(totals.calls),
                      count: totals.calls,
                    },
                  )}
                </span>
              </div>
              {!!totals.unpriced && (
                <p className="text-xs text-warning">
                  {tr(
                    {
                      one: "{calls} unpriced call. Only known prices count toward spend.",
                      other:
                        "{calls} unpriced calls. Only known prices count toward spend.",
                    },
                    { count: totals.unpriced, calls: amount(totals.unpriced) },
                  )}
                </p>
              )}
              {!!totals.estimated && (
                <p className="text-xs text-muted-foreground">
                  {tr(
                    {
                      one: "Includes estimates for {count} interrupted call.",
                      other:
                        "Includes estimates for {count} interrupted calls.",
                    },
                    { count: totals.estimated },
                  )}
                </p>
              )}
              <DailyChart key={to} spend={daily.data} />
            </SettingsBody>
            <SettingsBody className="border-t">
              <Segmented
                className="grid grid-cols-3 sm:inline-flex sm:flex-wrap"
                aria-label={tr("Group spend by")}
                value={group}
                onValueChange={setGroup}
              >
                <SegmentedItem value="purpose">
                  {tr(groups.purpose)}
                </SegmentedItem>
                <SegmentedItem value="task">{tr(groups.task)}</SegmentedItem>
                <SegmentedItem value="person">
                  {tr(groups.person)}
                </SegmentedItem>
                {factory && (
                  <SegmentedItem value="agent">
                    {tr(groups.agent)}
                  </SegmentedItem>
                )}
                <SegmentedItem value="model">{tr(groups.model)}</SegmentedItem>
                <SegmentedItem value="project">
                  {tr(groups.project)}
                </SegmentedItem>
                <SegmentedItem value="day">{tr(groups.day)}</SegmentedItem>
              </Segmented>
              {group === "purpose" &&
                table.data?.rows.some((r) => r.key === "legacy") && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {tr(
                      "Earlier reports count once per run on the day the session started. Individual call dates are unknown.",
                    )}
                  </p>
                )}
              {table.data ? (
                <table className="mt-3 w-full table-fixed text-left text-xs tabular-nums">
                  <thead className="text-muted-foreground">
                    <tr>
                      <th className="py-2 font-medium">{tr(groups[group])}</th>
                      <th className="w-1/4 text-right font-medium">
                        {tr("Tokens")}
                      </th>
                      <th className="w-1/3 text-right font-medium">
                        {tr("Spend")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="wrap-anywhere">
                    {table.data.rows.map((r) => (
                      <tr key={r.key ?? "none"} className="border-t">
                        <td className="py-2 pr-2">
                          {group === "purpose"
                            ? tr(
                                purposes[r.key ?? ""] ?? msg("Purpose unknown"),
                              )
                            : group === "day" && r.key
                              ? dayName(r.key)
                              : group === "task"
                                ? r.key
                                  ? sessionTitle(r.label ?? tr("Removed task"))
                                  : tr("Not part of a task")
                                : (r.label ??
                                  (group === "project"
                                    ? tr("No project")
                                    : group === "model"
                                      ? tr("Model not reported")
                                      : group === "person"
                                        ? r.key
                                          ? tr("Former member")
                                          : tr("No person recorded")
                                        : r.key
                                          ? tr("Former agent")
                                          : tr("No agent recorded")))}
                        </td>
                        <td className="text-right">{tokens(r)}</td>
                        <td className="py-2 pl-2 text-right">
                          {cost(r)}
                          {!!r.unpriced && (
                            <span className="block text-warning">
                              {unpriced(r.unpriced)}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <QueryState query={table} />
              )}
              {group === "task" && (table.data?.rows.length ?? 0) >= 200 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {tr("The 200 tasks that cost most.")}
                </p>
              )}
            </SettingsBody>
          </>
        )}
      </SettingsSection>
      <SettingsSection
        id="budgets"
        title={tr("Budgets")}
        icon={<Gauge />}
        description={
          isAdmin
            ? tr(
                "Limits apply to all model use. At a limit, requests pause until it resets or you raise it. People can keep working.",
              )
            : factory
              ? tr("Budgets for your agents. Administrators set the limits.")
              : tr("Administrators set the limits.")
        }
        action={
          isAdmin &&
          budgets.data && (
            <Button onClick={() => setEditing("add")}>
              <Plus aria-hidden className="size-3.5" />
              {tr("Set budget")}
            </Button>
          )
        }
      >
        {budgets.data ? (
          <SettingsList
            isEmpty={!budgets.data.budgets.length}
            empty={
              isAdmin
                ? tr("No spending limits set.")
                : factory
                  ? tr("No budgets set for your agents.")
                  : tr("No budgets set.")
            }
          >
            {budgets.data.budgets.map((b) => (
              <Budget
                key={b.id}
                budget={b}
                edit={() => setEditing(b)}
                reload={budgets.reload}
              />
            ))}
          </SettingsList>
        ) : (
          <QueryState query={budgets} />
        )}
        {isAdmin && editing && (
          <BudgetForm
            existing={budgets.data?.budgets ?? []}
            budget={editing === "add" ? undefined : editing}
            close={() => setEditing(undefined)}
            saved={() => {
              setEditing(undefined);
              budgets.reload();
            }}
          />
        )}
      </SettingsSection>
      {isAdmin && factory && <OrganizationTaskLimits />}
    </>
  );
}

function DailyChart({ spend }: { spend: Spend }) {
  const [selected, select] = useState(spend.to);
  const days = new Date(
    Date.UTC(Number(spend.to.slice(0, 4)), Number(spend.to.slice(5, 7)), 0),
  ).getUTCDate();
  const max = Math.max(0.000001, ...spend.rows.map((r) => r.costUsd ?? 0));
  const row = spend.rows.find((r) => r.key === selected);
  function summary(r: SpendSums) {
    return cost(r) + (r.unpriced ? " · " + unpriced(r.unpriced) : "");
  }
  return (
    <div>
      <div
        className="flex h-24 items-end gap-px border-b sm:gap-1"
        role="group"
        aria-label={tr("Daily spend")}
      >
        {Array.from({ length: days }, (_, index) => {
          const key =
            spend.from.slice(0, 8) + String(index + 1).padStart(2, "0");
          const r = spend.rows.find((day) => day.key === key);
          return r ? (
            <button
              key={key}
              type="button"
              className="flex h-full min-w-0 flex-1 flex-col justify-end rounded-t-sm focus-ring outline-none hover:bg-muted"
              aria-label={dayName(key) + " · " + summary(r)}
              aria-pressed={selected === key}
              onFocus={() => select(key)}
              onMouseEnter={() => select(key)}
              onClick={() => select(key)}
            >
              {!!r.unpriced && (
                <span className="h-1 w-full shrink-0 rounded-sm bg-warning" />
              )}
              {r.costUsd !== null && (
                <span
                  className={
                    "min-h-0.5 w-full rounded-t-sm " +
                    (selected === key ? "bg-brand" : "bg-foreground/70")
                  }
                  style={{ height: (r.costUsd / max) * 94 + "%" }}
                />
              )}
            </button>
          ) : (
            <span key={key} className="h-0.5 flex-1 bg-muted" />
          );
        })}
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-2 text-xs text-muted-foreground tabular-nums">
        <span>1</span>
        <span className="text-center">
          {dayName(selected)} · {row ? summary(row) : tr("No usage")}
        </span>
        <span>{days}</span>
      </div>
    </div>
  );
}

const scopeOf = (b: BudgetView) =>
  b.agent
    ? tr("Agent") + " · " + b.agent.name
    : b.project
      ? tr("Project") + " · " + b.project.name
      : tr("Organization");
function Budget({
  budget: b,
  edit,
  reload,
}: {
  budget: BudgetView;
  edit: () => void;
  reload: () => void;
}) {
  const { organization, isAdmin } = useWorkspace();
  const [removing, setRemoving] = useState(false);
  const period = b.period === "day" ? tr("Daily") : tr("Monthly");
  return (
    <SettingsBody className="space-y-2 text-[13px] wrap-anywhere">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 font-medium">
            {scopeOf(b)}
            {b.reached && (
              <StatusChip tone="attention">{tr("Limit reached")}</StatusChip>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {period} · {tr("Resets {time}", { time: absoluteTime(b.resetsAt) })}
          </p>
        </div>
        {isAdmin && (
          <div>
            <Button variant="secondary" size="sm" onClick={edit}>
              {tr("Change")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setRemoving(true)}>
              {tr("Remove")}
            </Button>
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
        {b.limitUsd !== null && (
          <span>
            {tr("{spentUsd} of {limitUsd}", {
              spentUsd: dollars(b.spentUsd),
              limitUsd: dollars(b.limitUsd),
            })}
          </span>
        )}
        {b.limitTokens !== null && (
          <span>
            {tr("{spentTokens} of {limitTokens} tokens", {
              spentTokens: amount(b.spentTokens),
              limitTokens: amount(b.limitTokens),
            })}
          </span>
        )}
      </div>
      {b.unpricedAgents.map((a) => (
        <p key={a.id} className="text-xs text-warning">
          {tr("{name} waits. {reason}", {
            name: a.name,
            reason: trServer(a.reason),
          })}
        </p>
      ))}
      {removing && isAdmin && (
        <SettingsDialog
          danger
          title={tr("Remove budget?")}
          action={tr("Remove")}
          onClose={() => setRemoving(false)}
          save={async () => {
            await callCapability("removeBudget", {
              organizationId: organization.id,
              budgetId: b.id,
            });
            setRemoving(false);
            reload();
          }}
        >
          {b.period === "day"
            ? tr(
                "{scope} will lose this daily limit. Tasks waiting on it can continue. Other limits still apply.",
                { scope: scopeOf(b) },
              )
            : tr(
                "{scope} will lose this monthly limit. Tasks waiting on it can continue. Other limits still apply.",
                { scope: scopeOf(b) },
              )}
        </SettingsDialog>
      )}
    </SettingsBody>
  );
}

function BudgetForm({
  budget,
  existing,
  close,
  saved,
}: {
  budget?: BudgetView;
  existing: BudgetView[];
  close: () => void;
  saved: () => void;
}) {
  const { organization, projects } = useWorkspace();
  const { agents } = useFactory();
  const [scope, setScope] = useState(
    budget?.agent ? "agent" : budget?.project ? "project" : "org",
  );
  const [id, setId] = useState(budget?.agent?.id ?? budget?.project?.id ?? "");
  const [period, setPeriod] = useState<BudgetView["period"]>(
    budget?.period ?? "month",
  );
  const [money, setMoney] = useState(String(budget?.limitUsd ?? ""));
  const [limit, setLimit] = useState(String(budget?.limitTokens ?? ""));
  const agentId = scope === "agent" ? id : null;
  const projectId = scope === "project" ? id : null;
  const duplicate =
    !budget &&
    existing.some(
      (b) =>
        b.period === period &&
        (b.project?.id ?? null) === projectId &&
        (b.agent?.id ?? null) === agentId,
    );
  return (
    <SettingsDialog
      title={budget ? tr("Change budget") : tr("Set budget")}
      action={budget ? tr("Save changes") : tr("Set budget")}
      onClose={close}
      disabled={duplicate || (!limit && !money) || (scope !== "org" && !id)}
      save={async () => {
        await callCapability("setBudget", {
          organizationId: organization.id,
          projectId,
          agentId,
          period,
          limitUsd: money ? Number(money) : null,
          limitTokens: limit ? Number(limit) : null,
        });
        saved();
      }}
    >
      {budget ? (
        <p>
          {scopeOf(budget)} · {period === "day" ? tr("Daily") : tr("Monthly")}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Choice
              label={tr("Limit for")}
              value={scope}
              onChange={(v) => {
                setScope(v);
                setId("");
              }}
              options={[
                { value: "org", label: tr("Organization") },
                { value: "project", label: tr("Project") },
                ...(organization.parts.factory
                  ? [{ value: "agent", label: tr("Agent") }]
                  : []),
              ]}
            />
            <Choice
              label={tr("Resets")}
              value={period}
              onChange={setPeriod}
              options={[
                { value: "day", label: tr("Daily") },
                { value: "month", label: tr("Monthly") },
              ]}
            />
          </div>
          {scope !== "org" && (
            <Choice
              label={scope === "agent" ? tr("Agent") : tr("Project")}
              value={id}
              onChange={setId}
              placeholder={
                scope === "agent"
                  ? tr("Choose an agent")
                  : tr("Choose a project")
              }
              options={(scope === "agent"
                ? agents.filter(
                    (a) => a.kind === "runner" || a.kind === "hosted",
                  )
                : projects
              )
                .filter((a) => !a.archivedAt)
                .map((a) => ({ value: a.id, label: a.name }))}
            />
          )}
        </>
      )}
      {duplicate && (
        <p role="alert" className="text-warning">
          {tr("A budget already covers this period. Change it in the list.")}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field
          label={tr("US dollars")}
          type="number"
          step="0.000001"
          min="0.000001"
          max="1000000000"
          placeholder={tr("e.g. 50")}
          value={money}
          onChange={(e) => setMoney(e.target.value)}
        />
        <Field
          label={tr("Tokens")}
          type="number"
          min={1}
          max={1e15}
          step={1}
          placeholder={tr("e.g. 100000")}
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
        />
      </div>
      <p className="text-muted-foreground">
        {tr(
          "Set either limit or both. When one is reached, tasks wait until the limit resets or an administrator raises it. A dollar limit also holds tasks whose model price is unknown.",
        )}
      </p>
    </SettingsDialog>
  );
}
