import type { ReactNode } from "react";
import { DotArt, type DotArtKind } from "@lictory/ui/dot-art";
import { cn } from "@lictory/core/lib/utils";
import { Heading } from "@lictory/ui/heading";

export { Avatar } from "@lictory/ui/avatar";

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border bg-card px-1 font-mono text-[10px] font-medium text-muted-foreground shadow-xs">
      {children}
    </kbd>
  );
}

export function Badge({
  children,
  tone = "neutral",
  className,
}: {
  children: ReactNode;
  tone?: "neutral" | "good" | "warning" | "danger" | "info";
  className?: string;
}) {
  return (
    <span
      className={cn(
        // Soft status labels: a tint, a hairline of the same hue, no fill.
        "inline-flex h-5 items-center gap-1 rounded-sm px-1.5 text-[11px] font-medium whitespace-nowrap ring-1 ring-inset",
        // Text leans a fifth toward the foreground: darker in light themes,
        // lighter in dark ones, so 11px labels keep 4.5:1 on their tint and
        // on hovered rows in every theme.
        tone === "good" &&
          "bg-success/8 text-[color-mix(in_oklab,var(--success)_80%,var(--foreground))] ring-success/20",
        tone === "warning" &&
          "bg-warning/8 text-[color-mix(in_oklab,var(--warning)_80%,var(--foreground))] ring-warning/25",
        tone === "danger" &&
          "bg-destructive/8 text-[color-mix(in_oklab,var(--destructive)_80%,var(--foreground))] ring-destructive/20",
        tone === "info" &&
          "bg-info/8 text-[color-mix(in_oklab,var(--info)_80%,var(--foreground))] ring-info/25",
        tone === "neutral" &&
          "bg-muted text-muted-foreground ring-foreground/8",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function EmptyState({
  title,
  children,
  action,
  illustration,
}: {
  illustration?: DotArtKind;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-sm px-4 py-12 text-center sm:py-16">
      {illustration && <DotArt kind={illustration} />}
      <h2 className="type-empty">{title}</h2>
      {children && (
        <div className="mt-2 text-[13px] leading-5 text-muted-foreground">
          {children}
        </div>
      )}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function SectionLabel({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  // A heading at the level of where it sits (see `HeadingScope`).
  return (
    <Heading
      className={cn(
        // Section captions: sans 12px semibold, muted. Mono is for
        // identifiers (keys, SHAs, branches, handles) and code only.
        "text-xs font-semibold text-muted-foreground",
        className,
      )}
    >
      {children}
    </Heading>
  );
}
