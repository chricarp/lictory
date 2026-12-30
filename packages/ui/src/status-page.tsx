import type { ComponentType, ReactNode } from "react";

import { cn } from "@lictory/core/lib/utils";
import { DotArt, type DotArtKind } from "@lictory/ui/dot-art";

type Icon = ComponentType<{ className?: string; strokeWidth?: number }>;

const wells = {
  neutral: "bg-muted text-muted-foreground",
  warning: "bg-warning/10 text-warning-ink",
  danger: "bg-destructive/10 text-destructive-ink",
} as const;

export function StatusPage({
  brand,
  icon: Icon,
  tone = "neutral",
  kicker,
  title,
  illustration,
  children,
  actions,
  detail,
}: {
  brand?: ReactNode;
  icon: Icon;
  tone?: keyof typeof wells;
  kicker?: string;
  title: string;
  illustration?: DotArtKind;
  children?: ReactNode;
  actions?: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      {brand && (
        <header className="mx-auto flex h-18 w-full max-w-6xl items-center px-5 sm:px-8">
          {brand}
        </header>
      )}
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 py-16 text-center">
        {/* One piece of art: the illustration, or the icon in its well
            where no illustration fits; never both. */}
        {illustration ? (
          <DotArt kind={illustration} />
        ) : (
          <div
            className={cn(
              "lictory-enter mx-auto mb-6 grid size-14 place-items-center rounded-xl",
              wells[tone],
            )}
          >
            <Icon className="size-7" strokeWidth={1.75} />
          </div>
        )}
        {kicker && (
          <p className="lictory-enter lictory-enter-delay-1 mb-2 text-[13px] font-medium text-muted-foreground">
            {kicker}
          </p>
        )}
        <h1 className="lictory-enter lictory-enter-delay-1 type-hero">
          {title}
        </h1>
        {children && (
          <div className="lictory-enter lictory-enter-delay-2 mt-3 text-sm leading-6 text-muted-foreground">
            {children}
          </div>
        )}
        {detail && (
          <p
            role="alert"
            className="lictory-enter lictory-enter-delay-2 mt-4 rounded-lg bg-muted px-3 py-2 text-left text-[13px] leading-5 text-muted-foreground"
          >
            {detail}
          </p>
        )}
        {actions && (
          <div className="lictory-enter lictory-enter-delay-3 mt-8 flex flex-wrap justify-center gap-2">
            {actions}
          </div>
        )}
      </main>
    </div>
  );
}

export function MissingState({
  icon: Icon,
  tone = "neutral",
  title,
  illustration,
  children,
  action,
  headingLevel = 1,
}: (
  | { icon: Icon; illustration?: DotArtKind }
  // One piece of art: an illustration needs no icon well.
  | { icon?: undefined; illustration: DotArtKind }
) & {
  tone?: keyof typeof wells;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  // 1 when the state is the whole page (not found, no access); 2 under a
  // page header, whose title is already the page's h1.
  headingLevel?: 1 | 2;
}) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return (
    <div className="grid min-h-full place-items-center px-6 py-16">
      <div className="mx-auto max-w-sm text-center">
        {illustration ? (
          <DotArt kind={illustration} />
        ) : (
          Icon && (
            <div
              className={cn(
                "mx-auto mb-4 grid size-10 place-items-center rounded-lg",
                wells[tone],
              )}
            >
              <Icon className="size-5" strokeWidth={1.75} />
            </div>
          )
        )}
        <Heading className="type-empty">{title}</Heading>
        {children && (
          <div className="mt-2 text-[13px] leading-5 text-muted-foreground">
            {children}
          </div>
        )}
        {action && (
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            {action}
          </div>
        )}
      </div>
    </div>
  );
}
