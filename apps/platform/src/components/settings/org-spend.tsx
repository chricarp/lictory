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

const purposes: Record<string, string> = {
  machine: "Agents on machines",
  hosted: "Agents in Lictory",
  litto: "Litto",
  analysis: "Reviews and proposals",
  summary: "Summaries",
  legacy: "Earlier session reports",
};
const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const dollars = (n: number) => (n > 0 && n < 0.01 ? "< $0.01" : usd.format(n));
const tokens = (r: SpendSums) =>
  (r.inputTokens + r.outputTokens).toLocaleString("en");
const cost = (r: SpendSums) =>
  r.costUsd === null ? "Price unknown" : dollars(r.costUsd);
const dayName = (key: string) =>
  new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(key));
const unpriced = (n: number) =>
  n.toLocaleString("en") + " unpriced " + (n === 1 ? "call" : "calls");

export function OrganizationSpend() {
  const { isAdmin, organization } = useWorkspace();
  const { factory } = organization.parts;
  const [group, setGroup] = useState<
    "purpose" | "task" | "person" | "agent" | "model" | "project" | "day"
  >("purpose");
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
        title="Spend this month"
        icon={<ChartColumn />}
        description={
          isAdmin
            ? "All model use · UTC"
            : factory
              ? "Your requests and your agents · UTC"
              : "Your requests · UTC"
        }
        action={
          <Button variant="ghost" size="sm" onClick={reload}>
            <RefreshCw aria-hidden className="size-3" />
            Refresh
          </Button>
        }
      >
        {!daily.data || !totals ? (
          <QueryState query={daily} />
        ) : !totals.calls ? (
          <SettingsBody className="text-[13px] text-muted-foreground">
            No usage yet this month. Spend appears after the first model
            request.
          </SettingsBody>
        ) : (
          <>
            <SettingsBody className="space-y-3">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 tabular-nums">
                <span className="text-2xl font-semibold tracking-tight">
                  {cost(totals)}
                </span>
                <span className="text-[13px] text-muted-foreground">
                  {tokens(totals)} tokens · {totals.calls.toLocaleString("en")}{" "}
                  {totals.calls === 1 ? "call" : "calls"}
                </span>
              </div>
              {!!totals.unpriced && (
                <p className="text-xs text-warning">
                  {unpriced(totals.unpriced)}. Only known prices count toward
                  spend.
                </p>
              )}
              {!!totals.estimated && (
                <p className="text-xs text-muted-foreground">
                  Includes estimates for {totals.estimated} interrupted{" "}
                  {totals.estimated === 1 ? "call" : "calls"}.
                </p>
              )}
              <DailyChart key={to} spend={daily.data} />
            </SettingsBody>
            <SettingsBody className="border-t">
              <Segmented
                className="grid grid-cols-3 sm:inline-flex sm:flex-wrap"
                aria-label="Group spend by"
                value={group}
                onValueChange={setGroup}
              >
                <SegmentedItem value="purpose">Purpose</SegmentedItem>
                <SegmentedItem value="task">Task</SegmentedItem>
                <SegmentedItem value="person">Person</SegmentedItem>
                {factory && <SegmentedItem value="agent">Agent</SegmentedItem>}
                <SegmentedItem value="model">Model</SegmentedItem>
                <SegmentedItem value="project">Project</SegmentedItem>
                <SegmentedItem value="day">Day</SegmentedItem>
              </Segmented>
              {group === "purpose" &&
                table.data?.rows.some((r) => r.key === "legacy") && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Earlier reports count once per run on the day the session
                    started. Individual call dates are unknown.
                  </p>
                )}
              {table.data ? (
                <table className="mt-3 w-full table-fixed text-left text-xs tabular-nums">
                  <thead className="text-muted-foreground">
                    <tr>
                      <th className="py-2 font-medium capitalize">{group}</th>
                      <th className="w-1/4 text-right font-medium">Tokens</th>
                      <th className="w-1/3 text-right font-medium">Spend</th>
                    </tr>
                  </thead>
                  <tbody className="wrap-anywhere">
                    {table.data.rows.map((r) => (
                      <tr key={r.key ?? "none"} className="border-t">
                        <td className="py-2 pr-2">
                          {group === "purpose"
                            ? (purposes[r.key ?? ""] ?? "Purpose unknown")
                            : group === "day" && r.key
                              ? dayName(r.key)
                              : group === "task"
                                ? r.key
                                  ? sessionTitle(r.label ?? "Removed task")
                                  : "Not part of a task"
                                : (r.label ??
                                  (group === "project"
                                    ? "No project"
                                    : group === "model"
                                      ? "Model not reported"
                                      : group === "person"
                                        ? r.key
                                          ? "Former member"
                                          : "No person recorded"
                                        : r.key
                                          ? "Former agent"
                                          : "No agent recorded"))}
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
                  The 200 tasks that cost most.
                </p>
              )}
            </SettingsBody>
          </>
        )}
      </SettingsSection>
      <SettingsSection
        id="budgets"
        title="Budgets"
        icon={<Gauge />}
        description={
          isAdmin
            ? "Limits apply to all model use. At a limit, requests pause until it resets or you raise it. People can keep working."
            : factory
              ? "Budgets for your agents. Administrators set the limits."
              : "Administrators set the limits."
        }
        action={
          isAdmin &&
          budgets.data && (
            <Button onClick={() => setEditing("add")}>
              <Plus aria-hidden className="size-3.5" />
              Set budget
            </Button>
          )
        }
      >
        {budgets.data ? (
          <SettingsList
            isEmpty={!budgets.data.budgets.length}
            empty={
              isAdmin
                ? "No spending limits set."
                : factory
                  ? "No budgets set for your agents."
                  : "No budgets set."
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
        aria-label="Daily spend"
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
          {dayName(selected)} · {row ? summary(row) : "No usage"}
        </span>
        <span>{days}</span>
      </div>
    </div>
  );
}

const scopeOf = (b: BudgetView) =>
  b.agent
    ? "Agent · " + b.agent.name
    : b.project
      ? "Project · " + b.project.name
      : "Organization";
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
  const period = b.period === "day" ? "Daily" : "Monthly";
  return (
    <SettingsBody className="space-y-2 text-[13px] wrap-anywhere">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 font-medium">
            {scopeOf(b)}
            {b.reached && (
              <StatusChip tone="attention">Limit reached</StatusChip>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {period} · Resets {absoluteTime(b.resetsAt)}
          </p>
        </div>
        {isAdmin && (
          <div>
            <Button variant="secondary" size="sm" onClick={edit}>
              Change
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setRemoving(true)}>
              Remove
            </Button>
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
        {b.limitUsd !== null && (
          <span>
            {dollars(b.spentUsd)} of {dollars(b.limitUsd)}
          </span>
        )}
        {b.limitTokens !== null && (
          <span>
            {b.spentTokens.toLocaleString("en")} of{" "}
            {b.limitTokens.toLocaleString("en")} tokens
          </span>
        )}
      </div>
      {b.unpricedAgents.map((a) => (
        <p key={a.id} className="text-xs text-warning">
          {a.name} waits. {a.reason}
        </p>
      ))}
      {removing && isAdmin && (
        <SettingsDialog
          danger
          title="Remove budget?"
          action="Remove"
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
          {scopeOf(b)} will lose this {period.toLowerCase()} limit. Tasks
          waiting on it can continue. Other limits still apply.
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
  const [amount, setAmount] = useState(String(budget?.limitTokens ?? ""));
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
      title={budget ? "Change budget" : "Set budget"}
      action={budget ? "Save changes" : "Set budget"}
      onClose={close}
      disabled={duplicate || (!amount && !money) || (scope !== "org" && !id)}
      save={async () => {
        await callCapability("setBudget", {
          organizationId: organization.id,
          projectId,
          agentId,
          period,
          limitUsd: money ? Number(money) : null,
          limitTokens: amount ? Number(amount) : null,
        });
        saved();
      }}
    >
      {budget ? (
        <p>
          {scopeOf(budget)} · {period === "day" ? "Daily" : "Monthly"}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Choice
              label="Limit for"
              value={scope}
              onChange={(v) => {
                setScope(v);
                setId("");
              }}
              options={[
                { value: "org", label: "Organization" },
                { value: "project", label: "Project" },
                ...(organization.parts.factory
                  ? [{ value: "agent", label: "Agent" }]
                  : []),
              ]}
            />
            <Choice
              label="Resets"
              value={period}
              onChange={setPeriod}
              options={[
                { value: "day", label: "Daily" },
                { value: "month", label: "Monthly" },
              ]}
            />
          </div>
          {scope !== "org" && (
            <Choice
              label={scope === "agent" ? "Agent" : "Project"}
              value={id}
              onChange={setId}
              placeholder={
                "Choose " + (scope === "agent" ? "an agent" : "a project")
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
          A budget already covers this period. Change it in the list.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field
          label="US dollars"
          type="number"
          step="0.000001"
          min="0.000001"
          max="1000000000"
          placeholder="e.g. 50"
          value={money}
          onChange={(e) => setMoney(e.target.value)}
        />
        <Field
          label="Tokens"
          type="number"
          min={1}
          max={1e15}
          step={1}
          placeholder="e.g. 100000"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </div>
      <p className="text-muted-foreground">
        Set either limit or both. When one is reached, tasks wait until the
        limit resets or an administrator raises it. A dollar limit also holds
        tasks whose model price is unknown.
      </p>
    </SettingsDialog>
  );
}
