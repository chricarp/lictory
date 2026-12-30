import type { ReactNode } from "react";
import { Settings2 } from "lucide-react";
import {
  SettingsNavigation,
  useSelectedSetting,
} from "@lictory/platform/components/workspace/settings-navigation";
import { PageHeader } from "@lictory/platform/components/shell/page-header";
import { cn } from "@lictory/core/lib/utils";
import { docsUrl, type DocsPage } from "@lictory/core/lib/docs-links";
import { Heading, HeadingScope } from "@lictory/ui/heading";
import { tr } from "@lictory/core/i18n/text";

// Shared surfaces for settings pages. A group names a context ("Workspace",
// "People & access"); a section is one card inside it with a stable anchor id
// so the page nav can link to it.

export function SettingsGroup({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-4">
      <div className="px-1">
        <Heading className="text-xs font-semibold text-muted-foreground">
          {title}
        </Heading>
        {description && (
          <p className="mt-1 text-[13px] text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      <HeadingScope>
        <div className="space-y-4">{children}</div>
      </HeadingScope>
    </div>
  );
}

export function SettingsSection({
  id,
  icon,
  title,
  description,
  action,
  children,
  footer,
  className,
  learnMore,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  description?: ReactNode;
  // The documentation page that explains what the one-line description
  // leaves out.
  learnMore?: DocsPage;
  action?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={cn(
        "scroll-mt-16 rounded-xl bg-card shadow-(--shadow-border)",
        className,
      )}
    >
      {/* Wraps the actions below the title when both don't fit, so a narrow
          screen never squeezes the description to one word per line. */}
      <div className="flex flex-wrap items-start gap-3 px-5 py-4">
        {/* On phones the icon would keep a 44px gutter beside every line
            of the description: the title carries the section alone. */}
        <div className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-foreground max-sm:hidden [&>svg]:size-4">
          {icon}
        </div>
        <div
          className={cn(
            "min-w-0 flex-1 basis-48",
            !description && "self-center",
          )}
        >
          <Heading id={`${id}-title`} className="text-sm font-semibold">
            {title}
          </Heading>
          {description && (
            <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
              {description}
              {learnMore && (
                <>
                  {" "}
                  <LearnMore page={learnMore} />
                </>
              )}
            </p>
          )}
        </div>
        {action && <div className="flex shrink-0 items-center">{action}</div>}
      </div>
      <HeadingScope>
        <div className="border-t border-border">{children}</div>
      </HeadingScope>
      {footer && (
        <div className="border-t border-border px-5 py-3 text-xs leading-5 text-muted-foreground">
          {footer}
        </div>
      )}
    </section>
  );
}

// Content padding for sections whose body is a form or free text rather than a
// divided list.
export function SettingsBody({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={cn("px-5 py-4", className)}>{children}</div>;
}

// A stacked list whose rows are separated by hairlines; rows own their padding.
export function SettingsList({
  children,
  empty,
  isEmpty,
}: {
  children: ReactNode;
  empty: ReactNode;
  isEmpty: boolean;
}) {
  if (isEmpty)
    return (
      <div className="px-5 py-6 text-center text-[13px] text-muted-foreground">
        {empty}
      </div>
    );
  return <div className="divide-y divide-border">{children}</div>;
}

// Subheading inside a section body (e.g. "Labels" / "Milestones").
export function SettingsSubheading({
  children,
  action,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-5 pt-4 pb-2">
      <Heading className="text-[13px] font-medium">{children}</Heading>
      {action}
    </div>
  );
}

export function InlineError({
  children,
  id,
}: {
  children?: string;
  // Referenced by the fields it is about (`aria-describedby`).
  id?: string;
}) {
  if (!children) return null;
  return (
    <p id={id} role="alert" className="text-xs text-destructive">
      {children}
    </p>
  );
}

// Settings pages (organization and project) share one frame: a header naming
// the scope, a section nav with real routes, and one section at a time.
export type SettingsNavItem = {
  id: string;
  label: string;
  href: string;
  // Groups render as small captions above their items.
  group?: string;
};
export function SettingsLayout({
  title,
  subtitle,
  nav,
  children,
}: {
  // The scope: "Organization settings", the project's name.
  title: string;
  subtitle?: ReactNode;
  nav: SettingsNavItem[];
  children: ReactNode;
}) {
  const selected = useSelectedSetting(nav);
  return (
    <div className="flex h-full flex-col">
      {/* The section is the page's title; the scope it belongs to is the
          breadcrumb before it. */}
      <PageHeader
        title={selected?.label ?? title}
        icon={<Settings2 />}
        breadcrumbs={nav[0] ? [{ label: title, href: nav[0].href }] : []}
        meta={subtitle}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-5xl px-4 pt-4 pb-16 sm:px-6 lg:pt-8">
          <div className="gap-10 lg:grid lg:grid-cols-[176px_minmax(0,1fr)]">
            <SettingsNavigation nav={nav} selected={selected?.id} />
            <div className="min-w-0 space-y-6">{children}</div>
          </div>
        </div>
      </div>
    </div>
  );
}

// Read-only notice for people who can see settings but not change them.
export function ReadOnlyNotice({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed px-4 py-3 text-[13px] text-muted-foreground">
      {children}
    </p>
  );
}

// A link to the documentation after a one-sentence explanation. It opens in
// a new tab, so the settings being read stay where they are.
export function LearnMore({
  page,
  children,
}: {
  page: DocsPage;
  children?: string;
}) {
  return (
    <a
      href={docsUrl(page)}
      target="_blank"
      rel="noreferrer"
      className="font-medium whitespace-nowrap text-foreground underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground"
    >
      {children ?? tr("Learn more")}{" "}
      <span className="sr-only"> {tr("(opens in a new tab)")}</span>
    </a>
  );
}
