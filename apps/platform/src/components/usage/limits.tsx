import { cn } from "@lictory/core/lib/utils";
import { paths } from "@lictory/core/lib/paths";
import { absoluteTime, relativeTime } from "@lictory/core/lib/work-items";
import type { PlanUsage, UsageTool } from "@lictory/core/contracts/usage";
import { intlLocale, msg, tr, type Message } from "@lictory/core/i18n/text";
import {
  limitedTools,
  type PlanLimits,
  type PlanWindow,
} from "@lictory/machine-protocol/sign-ins";
import { Button } from "@lictory/ui/button";
import { EmptyState } from "@lictory/ui/primitives";
import { Link } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { pace, type Pace } from "@lictory/platform/components/usage/limit-pace";
import {
  percent,
  toolColor,
  toolLabel,
} from "@lictory/platform/components/usage/format";
import { Dot } from "@lictory/platform/components/usage/usage-chart";

const kinds: Record<PlanWindow["kind"], Message> = {
  session: msg("Session"),
  weekly: msg("Weekly"),
  monthly: msg("Monthly"),
  credit: msg("Extra usage"),
};

function until(at: string, now = Date.now()) {
  const minutes = Math.max(1, Math.round((Date.parse(at) - now) / 60_000));
  const [value, unit] =
    minutes < 90
      ? ([minutes, "minute"] as const)
      : minutes < 48 * 60
        ? ([Math.round(minutes / 60), "hour"] as const)
        : ([Math.round(minutes / 1440), "day"] as const);
  return new Intl.NumberFormat(intlLocale(), {
    style: "unit",
    unit,
    unitDisplay: "long",
  }).format(value);
}

// What the vendors count against each coding plan. Lictory only repeats it.
export function PlanLimitsView({
  plans,
  tool,
}: {
  plans: readonly PlanUsage[];
  tool: UsageTool | undefined;
}) {
  const { organization } = useWorkspace();
  const shown = plans.filter((p) => !tool || p.tool === tool);
  if (!shown.length)
    return (
      <EmptyState
        title={tr("No coding plans")}
        action={
          <Button
            variant="secondary"
            render={<Link href={paths.settings(organization.slug, "models")} />}
          >
            {tr("Open models")}
          </Button>
        }
      >
        {tr("Connect a plan and sign in on a machine to see its limits here.")}
      </EmptyState>
    );
  return (
    <div className="flex flex-col gap-8">
      {shown.map((plan) => (
        <section
          key={plan.id}
          aria-label={plan.name}
          className="flex flex-col gap-4 not-first:border-t not-first:border-foreground/24 not-first:pt-4"
        >
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <h2 className="flex items-center gap-2 type-section">
              <Dot tool={plan.tool} />
              {plan.name}
            </h2>
            <span className="text-xs text-muted-foreground">
              {[toolLabel(plan.tool), plan.personal && tr("Only yours")]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
          {plan.accounts.length === 0 && (
            <p className="text-[13px] text-muted-foreground">
              {tr("Not signed in on any machine.")}
            </p>
          )}
          {plan.accounts.map(({ account, limits }, i) => (
            <Account
              key={i}
              name={
                account ??
                (plan.accounts.length > 1
                  ? tr("Account {number}", { number: i + 1 })
                  : null)
              }
              tool={plan.tool}
              limits={limits}
            />
          ))}
        </section>
      ))}
    </div>
  );
}

function Account({
  name,
  tool,
  limits,
}: {
  name: string | null;
  tool: PlanUsage["tool"];
  limits: PlanLimits | null;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">
        {name}
        {name && limits && " · "}
        {limits && (
          <span title={absoluteTime(limits.checkedAt)}>
            {tr("Checked {time}", { time: relativeTime(limits.checkedAt) })}
          </span>
        )}
      </p>
      {limits ? (
        <ul className="flex flex-col gap-3">
          {limits.windows.map((window, i) => (
            <Window
              key={i}
              window={window}
              tool={tool}
              at={pace(window, limits.checkedAt)}
            />
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-muted-foreground">
          {(limitedTools as readonly string[]).includes(tool)
            ? tr("No limits read yet. The machine asks after each task.")
            : tr("{tool} does not say how much of its plan is used.", {
                tool: toolLabel(tool),
              })}
        </p>
      )}
    </div>
  );
}

function Window({
  window,
  tool,
  at,
}: {
  window: PlanWindow;
  tool: PlanUsage["tool"];
  at: Pace;
}) {
  const label = window.model
    ? tr("{window}, {model}", {
        window: tr(kinds[window.kind]),
        model: window.model,
      })
    : tr(kinds[window.kind]);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 text-[13px] sm:grid-cols-[11rem_minmax(0,1fr)_10rem]">
      <span className="flex min-w-0 items-baseline justify-between gap-2">
        <span className="truncate">{label}</span>
        <span className="shrink-0 font-medium tabular-nums">
          {at.reset
            ? tr("Reset")
            : tr("{percent} used", {
                percent: percent(window.usedPercent / 100),
              })}
        </span>
      </span>
      <span
        aria-hidden
        className="relative h-2 rounded-full bg-muted max-sm:order-last max-sm:col-span-2"
      >
        {!at.reset && window.usedPercent > 0 && (
          <span
            className={cn(
              "absolute inset-y-0 left-0 min-w-2 rounded-full",
              window.usedPercent >= 90 && "bg-warning",
            )}
            style={{
              width: `${window.usedPercent}%`,
              ...(window.usedPercent < 90 && {
                backgroundColor: toolColor(tool),
              }),
            }}
          />
        )}
        {at.elapsed !== null && (
          <span
            title={tr("Where even use would be now")}
            className="absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
            style={{ left: `${at.elapsed}%` }}
          />
        )}
      </span>
      <span
        className="text-right text-xs text-muted-foreground tabular-nums"
        title={window.resetsAt ? absoluteTime(window.resetsAt) : undefined}
      >
        {window.resetsAt &&
          !at.reset &&
          tr("Resets in {time}", { time: until(window.resetsAt) })}
      </span>
    </li>
  );
}
