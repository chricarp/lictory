import { percent } from "@lictory/platform/components/usage/format";

export type Segment = { label: string; value: number; color: string };

// Parts of one total. The list under the bar says every figure, so the bar
// itself is for the eye only.
export function ShareBar({
  label,
  segments,
  format,
}: {
  label: string;
  segments: readonly Segment[];
  format: (value: number) => string;
}) {
  const shown = segments.filter((s) => s.value > 0);
  const total = shown.reduce((sum, s) => sum + s.value, 0);
  if (total <= 0) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <h3 className="text-[13px] font-medium">{label}</h3>
      <div aria-hidden className="flex h-2 gap-0.5">
        {shown.map((s) => (
          <div
            key={s.label}
            title={`${s.label} · ${format(s.value)} · ${percent(s.value / total)}`}
            className="h-full min-w-1 rounded-xs first:rounded-l-full last:rounded-r-full"
            style={{
              flex: `${(s.value / total) * 100} 1 0`,
              backgroundColor: s.color,
            }}
          />
        ))}
      </div>
      <ul
        aria-label={label}
        className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums"
      >
        {shown.map((s) => (
          <li key={s.label} className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="size-2 rounded-xs"
              style={{ backgroundColor: s.color }}
            />
            <span className="text-muted-foreground">{s.label}</span>
            <span>{format(s.value)}</span>
            <span className="text-muted-foreground">
              {percent(s.value / total)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
