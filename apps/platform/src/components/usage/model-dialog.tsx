import { Dialog } from "@lictory/ui/dialog";
import { tr } from "@lictory/core/i18n/text";
import {
  figuresOf,
  priceUnknown,
  seriesOf,
  summarize,
  type Metric,
  type Model,
} from "@lictory/platform/components/usage/derive";
import {
  count,
  dollars,
  modelLabel,
  percent,
  tokens,
  toolLabel,
} from "@lictory/platform/components/usage/format";
import { Shares, Stat } from "@lictory/platform/components/usage/shares";
import { UsageChart } from "@lictory/platform/components/usage/usage-chart";
import type { UsageReport } from "@lictory/core/contracts/usage";

// One model of one coding tool, over the same period.
export function ModelDialog({
  model,
  report,
  metric,
  onClose,
}: {
  model: Model;
  report: UsageReport;
  metric: Metric;
  onClose: () => void;
}) {
  const summary = summarize({
    ...report,
    buckets: report.buckets.filter(
      (b) => seriesOf(b) === model.tool && b.model === model.model,
    ),
  });
  const { total } = summary;
  const unknown = priceUnknown(total);
  const all = figuresOf(report.buckets).cost;
  return (
    <Dialog
      title={modelLabel(model.model)}
      description={
        toolLabel(model.tool) +
        (unknown || !all
          ? ""
          : " · " + tr("{share} of cost", { share: percent(total.cost / all) }))
      }
      onClose={onClose}
      width="max-w-3xl"
      scrollLabel={modelLabel(model.model)}
    >
      <div className="flex flex-col gap-6">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          <Stat label={tr("Cost")}>
            {unknown ? tr("Unpriced") : dollars(total.cost)}
          </Stat>
          <Stat label={tr("Tokens")}>{tokens(total.tokens)}</Stat>
          <Stat label={tr("Cache savings")}>
            {unknown ? "–" : dollars(total.saved)}
          </Stat>
          <Stat label={tr("Calls")}>{count(total.calls)}</Stat>
        </dl>
        {/* An unknown price is not zero, so the chart shows its tokens. */}
        <UsageChart
          periods={summary.periods}
          tools={[model.tool]}
          metric={unknown ? "tokens" : metric}
        />
        <div className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
          <Shares summary={summary} show="cost" />
          <Shares summary={summary} show="tokens" />
        </div>
      </div>
    </Dialog>
  );
}
