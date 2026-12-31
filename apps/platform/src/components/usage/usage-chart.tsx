import { useState, type PointerEvent } from "react";
import { cn } from "@lictory/core/lib/utils";
import { tr } from "@lictory/core/i18n/text";
import type { UsageTool } from "@lictory/core/contracts/usage";
import {
  valueOf,
  type Metric,
  type Period,
} from "@lictory/platform/components/usage/derive";
import {
  amountOf,
  isHour,
  periodLabel,
  toolColor,
  toolLabel,
} from "@lictory/platform/components/usage/format";

// The curve, the scale and the layered areas are adapted from T3 Code's usage
// chart (MIT, see THIRD_PARTY_NOTICES.md).

const WIDTH = 960;
const HEIGHT = 260;
const TOP = 8;
const TICKS = 4;

type Point = { x: number; y: number };

// Slopes of a monotone cubic: the line never dips below a value it joins.
function tangents(points: readonly Point[]) {
  const slopes = points
    .slice(1)
    .map((p, i) => (p.y - points[i]!.y) / (p.x - points[i]!.x));
  const at = points.map((_, i) => {
    const before = slopes[i - 1] ?? slopes[i] ?? 0;
    const after = slopes[i] ?? before;
    return before * after <= 0 ? 0 : (before + after) / 2;
  });
  slopes.forEach((slope, i) => {
    if (!slope) {
      at[i] = at[i + 1] = 0;
      return;
    }
    const a = at[i]! / slope;
    const b = at[i + 1]! / slope;
    const length = Math.hypot(a, b);
    if (length > 3) {
      at[i] = (3 * a * slope) / length;
      at[i + 1] = (3 * b * slope) / length;
    }
  });
  return at;
}

export function curve(points: readonly Point[]) {
  if (points.length < 2) return "";
  const slope = tangents(points);
  const n = (value: number) => value.toFixed(2);
  return points.slice(1).reduce(
    (path, to, i) => {
      const from = points[i]!;
      const third = (to.x - from.x) / 3;
      return (
        path +
        ` C${n(from.x + third)},${n(from.y + slope[i]! * third)}` +
        ` ${n(to.x - third)},${n(to.y - slope[i + 1]! * third)}` +
        ` ${n(to.x)},${n(to.y)}`
      );
    },
    `M${n(points[0]!.x)},${n(points[0]!.y)}`,
  );
}

// Round steps up to the highest value; none finer than a label can say.
export function scaleTo(peak: number, finest: number) {
  if (peak <= 0) return { max: 0, ticks: [0] };
  const raw = peak / TICKS;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const lead = raw / magnitude;
  const step = Math.max(
    (lead > 5 ? 10 : lead > 2 ? 5 : lead > 1 ? 2 : 1) * magnitude,
    finest,
  );
  const count = Math.ceil(peak / step - 1e-9);
  return {
    max: count * step,
    ticks: Array.from({ length: count + 1 }, (_, i) => i * step),
  };
}

export function UsageChart({
  periods,
  tools,
  metric,
}: {
  periods: readonly Period[];
  tools: readonly UsageTool[];
  metric: Metric;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const format = amountOf(metric);
  const value = (period: Period | undefined, tool: UsageTool) => {
    const figures = period?.byTool.get(tool);
    return figures ? valueOf(figures, metric) : 0;
  };
  const totalOf = (period: Period) => valueOf(period.figures, metric);
  // Each line starts at zero: they are compared, not stacked.
  const { max, ticks } = scaleTo(
    Math.max(0, ...periods.flatMap((p) => tools.map((tool) => value(p, tool)))),
    metric === "tokens" ? 1 : 0.01,
  );
  const y = (n: number) =>
    max === 0 ? HEIGHT : HEIGHT - (n / max) * (HEIGHT - TOP);
  const step = WIDTH / Math.max(1, periods.length - 1);
  const lines = tools
    .map((tool) => ({
      tool,
      total: periods.reduce((sum, p) => sum + value(p, tool), 0),
      line: curve(
        periods.map((p, i) => ({ x: i * step, y: y(value(p, tool)) })),
      ),
    }))
    // The smaller ones on top, where they can be seen.
    .sort((a, b) => b.total - a.total);
  const at = hovered === null ? undefined : periods[hovered];
  const hour = isHour(periods[0]?.at ?? "");
  const title = hour
    ? metric === "cost"
      ? tr("Cost by hour")
      : tr("Tokens by hour")
    : metric === "cost"
      ? tr("Cost by day")
      : tr("Tokens by day");

  function point(event: PointerEvent<HTMLDivElement>) {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    if (!width || !periods.length) return;
    const share = Math.min(1, Math.max(0, (event.clientX - left) / width));
    setHovered(Math.round(share * (periods.length - 1)));
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h2 className="type-section">{title}</h2>
      <div className="flex flex-col gap-1">
        <div className="flex gap-2">
          <div aria-hidden className="relative h-56 w-14 shrink-0">
            {ticks.map((tick) => (
              <span
                key={tick}
                className="absolute right-0 -translate-y-1/2 text-[11px] text-muted-foreground tabular-nums"
                style={{ top: `${(y(tick) / HEIGHT) * 100}%` }}
              >
                {tick === 0 ? "0" : format(tick)}
              </span>
            ))}
          </div>
          <div
            data-usage-plot
            className="relative h-56 min-w-0 flex-1 touch-pan-y"
            onPointerMove={point}
            onPointerDown={point}
            onPointerLeave={() => setHovered(null)}
          >
            <svg
              aria-hidden
              className="size-full overflow-visible"
              viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
              preserveAspectRatio="none"
            >
              {ticks.map((tick) => (
                <line
                  key={tick}
                  x1={0}
                  x2={WIDTH}
                  y1={y(tick)}
                  y2={y(tick)}
                  stroke="var(--border)"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {lines.map(({ tool, line }) => (
                <path
                  key={tool}
                  d={`${line} L${WIDTH},${HEIGHT} L0,${HEIGHT} Z`}
                  fill={toolColor(tool)}
                  fillOpacity={0.12}
                />
              ))}
              {lines.map(({ tool, line }) => (
                <path
                  key={tool}
                  d={line}
                  fill="none"
                  stroke={toolColor(tool)}
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {hovered !== null && (
                <line
                  x1={hovered * step}
                  x2={hovered * step}
                  y1={TOP}
                  y2={HEIGHT}
                  stroke="var(--muted-foreground)"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>
            {at && hovered !== null && (
              <div
                aria-hidden
                className="pointer-events-none absolute top-2 z-10 min-w-40 rounded-lg border bg-popover px-2.5 py-2 text-xs shadow-(--shadow-panel)"
                style={
                  hovered * 2 < periods.length
                    ? {
                        left: `calc(${((hovered * step) / WIDTH) * 100}% + 12px)`,
                      }
                    : {
                        right: `calc(${100 - ((hovered * step) / WIDTH) * 100}% + 12px)`,
                      }
                }
              >
                <div className="mb-1 text-muted-foreground">
                  {periodLabel(at.at, true)}
                </div>
                {tools.map((tool) => (
                  <Row key={tool} label={toolLabel(tool)} tool={tool}>
                    {format(value(at, tool))}
                  </Row>
                ))}
                {tools.length > 1 && (
                  <Row label={tr("Total")} className="mt-1 border-t pt-1">
                    {format(totalOf(at))}
                  </Row>
                )}
              </div>
            )}
          </div>
        </div>
        <div
          aria-hidden
          className="flex justify-between pl-16 text-[11px] text-muted-foreground tabular-nums"
        >
          {[0, Math.floor(periods.length / 2), periods.length - 1].map((i) => (
            <span key={i}>{periods[i] && periodLabel(periods[i].at)}</span>
          ))}
        </div>
      </div>
      {/* The same figures for who cannot see or point at the plot. On a
          wrapper: a browser may not clip a table's caption by its own box. */}
      <div className="sr-only">
        <table>
          <caption>{title}</caption>
          <thead>
            <tr>
              <th scope="col">{hour ? tr("Hour") : tr("Day")}</th>
              {tools.map((tool) => (
                <th key={tool} scope="col">
                  {toolLabel(tool)}
                </th>
              ))}
              {tools.length > 1 && <th scope="col">{tr("Total")}</th>}
            </tr>
          </thead>
          <tbody>
            {periods.map((p) => (
              <tr key={p.at}>
                <th scope="row">{periodLabel(p.at, true)}</th>
                {tools.map((tool) => (
                  <td key={tool}>{format(value(p, tool))}</td>
                ))}
                {tools.length > 1 && <td>{format(totalOf(p))}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Row({
  label,
  tool,
  className,
  children,
}: {
  label: string;
  tool?: UsageTool;
  className?: string;
  children: string;
}) {
  return (
    <div className={cn("flex items-center justify-between gap-4", className)}>
      <span className="flex items-center gap-1.5 text-muted-foreground">
        {tool && <Dot tool={tool} />}
        {label}
      </span>
      <span className="tabular-nums">{children}</span>
    </div>
  );
}

export function Dot({ tool }: { tool: UsageTool }) {
  return (
    <span
      aria-hidden
      className="size-2 shrink-0 rounded-full"
      style={{ backgroundColor: toolColor(tool) }}
    />
  );
}
