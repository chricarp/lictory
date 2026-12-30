// Small, shared building blocks for the branch → commit → pull request →
// check → merge flow, so every surface speaks the same visual language.
import type { ReactNode } from "react";
import {
  Check,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleSlash,
  CircleX,
  GitBranch,
  GitMerge,
  GitPullRequest,
  GitPullRequestDraft,
  Loader2,
} from "lucide-react";
import {
  Tabs as TabsRoot,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@ui-sdk/react/tabs";
import { cn } from "@lictory/core/lib/utils";
import { statusToneClass } from "@lictory/ui/status-chip";
import { ScrollStrip } from "@lictory/platform/components/shell/scroll-strip";
import type { EntityOf } from "@lictory/core/contracts/protocol";
import { tr, trc } from "@lictory/core/i18n/text";

export type CheckState =
  "success" | "failure" | "pending" | "running" | "neutral" | "skipped";

export function CheckIcon({
  state,
  className,
}: {
  state: CheckState;
  className?: string;
}) {
  const base = cn("size-4 shrink-0", className);
  switch (state) {
    case "success":
      return <CircleCheck aria-hidden className={cn(base, "text-success")} />;
    case "failure":
      return <CircleX aria-hidden className={cn(base, "text-destructive")} />;
    case "running":
      return (
        <Loader2
          aria-hidden
          className={cn(
            base,
            "animate-spin text-warning motion-reduce:animate-none",
          )}
        />
      );
    case "pending":
      return <CircleDot aria-hidden className={cn(base, "text-warning")} />;
    case "skipped":
      return (
        <CircleSlash
          aria-hidden
          className={cn(base, "text-muted-foreground/70")}
        />
      );
    default:
      return (
        <CircleDashed
          aria-hidden
          className={cn(base, "text-muted-foreground")}
        />
      );
  }
}

type PrStatus = EntityOf<"pullRequest">["status"];
export const prStatusMeta: Record<
  PrStatus,
  {
    label: () => string;
    icon: typeof GitPullRequest;
    pill: string;
    text: string;
  }
> = {
  draft: {
    label: () => tr("Draft"),
    icon: GitPullRequestDraft,
    pill: "bg-muted text-muted-foreground ring-1 ring-foreground/8 ring-inset",
    text: "text-muted-foreground",
  },
  open: {
    label: () => tr("In review"),
    icon: GitPullRequest,
    pill: "bg-success/8 text-success-ink ring-1 ring-success/20 ring-inset",
    text: "text-success",
  },
  merged: {
    label: () => trc("feminine", "Applied"),
    icon: GitMerge,
    pill: `${statusToneClass.merged} ring-1 ring-inset`,
    text: "text-merged",
  },
};

export function PrStatusIcon({
  status,
  className,
}: {
  status: PrStatus;
  className?: string;
}) {
  const meta = prStatusMeta[status];
  const Icon = meta.icon;
  return (
    <Icon
      aria-label={meta.label()}
      className={cn("size-4 shrink-0", meta.text, className)}
    />
  );
}

export function BranchChip({
  name,
  onClick,
  muted,
}: {
  name: string;
  onClick?: () => void;
  muted?: boolean;
}) {
  const className = cn(
    "inline-flex max-w-full min-w-0 items-center gap-1 rounded-md bg-accent px-1.5 py-0.5 font-mono text-[12px] text-accent-foreground",
    muted && "bg-muted text-muted-foreground line-through",
    onClick && "focus-ring outline-none hover:bg-foreground/8",
  );
  const content = (
    <>
      <GitBranch aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{name}</span>
    </>
  );
  return onClick ? (
    <button type="button" className={className} onClick={onClick}>
      {content}
    </button>
  ) : (
    <span className={className}>{content}</span>
  );
}

// A branch name inside a sentence, in mono: an identifier.
export function BranchName({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-muted px-1 py-px font-mono text-[0.92em]">
      {children}
    </code>
  );
}

export type TabSpec<T extends string> = {
  id: T;
  label: string;
  count?: number;
  icon?: ReactNode;
  dot?: boolean;
};

// Underlined tabs over the views of one screen: arrow keys move between
// them. A view's content goes in a `TabPanel` with the tab's id.
export function Tabs<T extends string>({
  label,
  value,
  onChange,
  tabs,
  className,
  children,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  tabs: TabSpec<T>[];
  className?: string;
  children?: ReactNode;
}) {
  return (
    <TabsRoot
      value={value}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
      className={cn("block", className)}
    >
      <ScrollStrip>
        <TabsList
          aria-label={label}
          className="flex gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_var(--border)]"
        >
          {tabs.map((t) => (
            <TabsTab
              key={t.id}
              value={t.id}
              className="relative inline-flex h-9 items-center gap-1.5 border-b-2 border-transparent px-2.5 text-[13px] whitespace-nowrap text-muted-foreground focus-ring-inset transition-colors outline-none hover:text-foreground data-selected:border-foreground data-selected:font-medium data-selected:text-foreground"
            >
              {t.icon}
              {t.label}
              {t.count !== undefined && (
                <span className="rounded-full bg-foreground/8 px-1.5 text-[11px] text-muted-foreground tabular-nums">
                  {t.count}
                </span>
              )}
              {t.dot && (
                <span
                  role="img"
                  aria-label={tr("has uncommitted edits")}
                  className="size-1.5 rounded-full bg-warning"
                />
              )}
            </TabsTab>
          ))}
        </TabsList>
      </ScrollStrip>
      {children}
    </TabsRoot>
  );
}

// The content of one tab. `keepMounted` keeps it in the page, hidden, while
// another tab shows.
export function TabPanel({
  value,
  keepMounted,
  className,
  children,
}: {
  value: string;
  keepMounted?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <TabsPanel value={value} keepMounted={keepMounted} className={className}>
      {children}
    </TabsPanel>
  );
}

export type Step = { label: string; state: "done" | "current" | "upcoming" };

// The lifecycle of a change, so people always know where they are.
export function FlowSteps({ steps }: { steps: Step[] }) {
  return (
    <ol
      aria-label={tr("Change progress")}
      className="flex flex-wrap items-center gap-x-1 gap-y-2 text-[12px]"
    >
      {steps.map((s, i) => (
        <li key={s.label} className="flex items-center gap-1">
          {i > 0 && (
            <span
              aria-hidden
              className={cn(
                "mx-1 h-px w-5",
                s.state === "upcoming" ? "bg-border" : "bg-foreground/30",
              )}
            />
          )}
          <span
            aria-current={s.state === "current" ? "step" : undefined}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-sm py-0.5 pr-2 pl-0.5",
              s.state === "current" &&
                "bg-accent font-medium text-accent-foreground",
              s.state === "done" && "text-foreground",
              s.state === "upcoming" && "text-muted-foreground",
            )}
          >
            <span
              className={cn(
                "grid size-4 place-items-center rounded-full text-[10px] tabular-nums",
                s.state === "done" && "bg-foreground text-background",
                s.state === "current" && "bg-primary text-primary-foreground",
                s.state === "upcoming" && "border text-muted-foreground",
              )}
            >
              {s.state === "done" ? <Check className="size-2.5" /> : i + 1}
            </span>
            {s.label}
            {s.state !== "upcoming" && (
              <span className="sr-only">
                {" "}
                {s.state === "done" ? tr("(done)") : tr("(current step)")}
              </span>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

// A one-line explanation of what happens next, with the one action that does it.
export function NextStep({
  tone = "neutral",
  title,
  children,
  action,
}: {
  tone?: "neutral" | "success" | "warning";
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-lg border px-3.5 py-2.5",
        tone === "success" && "border-success/30 bg-success/5",
        tone === "warning" && "border-warning/40 bg-warning/5",
        tone === "neutral" && "bg-muted/30",
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium">{title}</p>
        {children && (
          <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
            {children}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

export function duration(from: string | null, to: string | null) {
  if (!from || !to) return undefined;
  const s = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
