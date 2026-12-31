import type { ReactNode } from "react";
import { tr, trc } from "@lictory/core/i18n/text";
import type { Summary } from "@lictory/platform/components/usage/derive";
import { dollars, tokens } from "@lictory/platform/components/usage/format";
import { ShareBar } from "@lictory/platform/components/usage/share-bar";

// Steps of one hue: the colors of the chart stay with the tools.
const step = (share: number) =>
  `color-mix(in oklab, var(--brand) ${share}%, var(--card))`;
const colors = {
  output: step(100),
  input: step(72),
  written: step(48),
  cached: step(28),
  other: "var(--input)",
};

export function Shares({
  summary: { total, keys, plans },
  show,
}: {
  summary: Summary;
  show: "cost" | "tokens" | "payment";
}) {
  if (show === "payment")
    return (
      <ShareBar
        label={tr("Cost by access")}
        format={dollars}
        segments={
          plans.calls && keys.calls
            ? [
                {
                  label: tr("API keys"),
                  value: keys.cost,
                  color: colors.output,
                },
                {
                  label: tr("Coding plans"),
                  value: plans.cost,
                  color: colors.written,
                },
              ]
            : []
        }
      />
    );
  const cost = show === "cost";
  return (
    <ShareBar
      label={cost ? tr("Cost by type") : tr("Tokens by type")}
      format={cost ? dollars : tokens}
      segments={[
        {
          label: trc("tokens", "Input"),
          value: cost
            ? total.inputCost
            : total.input - total.cached - total.written,
          color: colors.input,
        },
        {
          label: tr("Cache read"),
          value: cost ? total.readCost : total.cached,
          color: colors.cached,
        },
        {
          label: tr("Cache write"),
          value: cost ? total.writeCost : total.written,
          color: colors.written,
        },
        {
          label: trc("tokens", "Output"),
          value: cost ? total.outputCost : total.output,
          color: colors.output,
        },
        {
          label: trc("tokens", "Other"),
          value: cost ? total.otherCost : 0,
          color: colors.other,
        },
      ]}
    />
  );
}

export function Stat({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-base font-medium tabular-nums">{children}</dd>
    </div>
  );
}
