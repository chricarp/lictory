import type { ReactNode } from "react";

import { TrackedLink } from "@lictory/marketing/components/marketing/tracked-link";
import { releaseName } from "@lictory/marketing/content/downloads";
import type { CtaPageType } from "@lictory/marketing/lib/cta-analytics";

// What the download pages of Lictory and Lictory Shift are made of.

export const textLink =
  "text-foreground underline decoration-foreground/25 underline-offset-4 hover:decoration-foreground";

const buttonLink =
  "inline-flex h-9 shrink-0 items-center justify-center rounded-full bg-card px-4 text-[13px] font-medium text-foreground shadow-[0_0_0_1px_var(--border),0_1px_2px_rgb(0_0_0/0.05)] transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60";

/**
 * One file: what it is, its name, and a plain link to it, or why there is
 * none (the release does not carry it, so the link would 404).
 */
export function FileRow({
  label,
  detail,
  file,
  href,
  available = true,
  missing,
  page,
}: {
  label: string;
  detail?: string;
  file: string;
  href: string;
  available?: boolean;
  missing?: ReactNode;
  /** The page the download is reported with. */
  page: CtaPageType;
}) {
  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p className="text-[15px] font-medium text-foreground">{label}</p>
        {detail ? (
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {detail}
          </p>
        ) : null}
        <p className="mt-1 font-mono text-[12px] [overflow-wrap:anywhere] text-muted-foreground">
          {file}
        </p>
      </div>
      {available ? (
        <TrackedLink
          href={href}
          tracking={{ cta: "download", placement: "list", page }}
          className={buttonLink}
        >
          Download<span className="sr-only"> {label}</span>
        </TrackedLink>
      ) : (
        <p className="shrink-0 text-sm leading-6 text-muted-foreground sm:max-w-56 sm:text-right">
          Not in {releaseName}.{missing ? <> {missing}</> : null}
        </p>
      )}
    </li>
  );
}

export function Files({ children }: { children: ReactNode }) {
  return (
    <ul className="mt-4 divide-y divide-border border-y border-border">
      {children}
    </ul>
  );
}

export function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="mt-16 scroll-mt-24"
    >
      <h2
        id={`${id}-title`}
        className="text-2xl font-semibold tracking-[-0.03em] sm:text-3xl"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

export function Lead({ children }: { children: ReactNode }) {
  return (
    <p className="mt-4 text-[15px] leading-7 text-foreground/80 sm:text-base sm:leading-8">
      {children}
    </p>
  );
}

// A command people copy: wrapped rather than clipped, so the whole command
// is readable at any width and zoom without scrolling.
export function Command({ children }: { children: string }) {
  return (
    <pre className="mt-3 rounded-lg border border-border bg-muted/40 p-4 text-[13px] leading-6 break-all whitespace-pre-wrap">
      <code>{children}</code>
    </pre>
  );
}
