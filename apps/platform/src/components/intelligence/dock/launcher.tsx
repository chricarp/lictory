import { useEffect, useSyncExternalStore } from "react";
import { Loader2 } from "lucide-react";
import { Toggle } from "@ui-sdk/react/toggle";
import { IntelligenceMark } from "@lictory/ui/intelligence-mark";
import { cn } from "@lictory/core/lib/utils";
import {
  reviewState,
  useDock,
  useDockState,
} from "@lictory/platform/components/intelligence/dock/store";
import { tr } from "@lictory/core/i18n/text";

const noSubscribe = () => () => undefined;
const isMac = () =>
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform);

function useLitto() {
  const store = useDock();
  const state = useDockState();
  const available = !!store;
  return { store, state, available };
}

const pill =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full text-[13px] font-medium whitespace-nowrap transition-[background-color,color,box-shadow,transform] duration-150 outline-none focus-ring active:scale-[0.97]";

// ⌘J / Ctrl+J opens and closes the side sheet from anywhere. It lives in the
// shell, not in the sheet: that loads late, and a shortcut pressed before
// would be lost with what is typed after it. The sheet takes the request as
// soon as it is there.
export function LittoShortcut({ onUse }: { onUse: () => void }) {
  const store = useDock();
  useEffect(() => {
    if (!store) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.shiftKey ||
        event.altKey ||
        event.key.toLowerCase() !== "j"
      )
        return;
      event.preventDefault();
      onUse();
      store.open({ toggle: true });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store, onUse]);
  return null;
}

// Opens and closes Litto's side sheet from a page header. `PageHeader`
// draws it last in every header, so the assistant is always in the same
// place and never floats over the work. Phones and tablets get the icon
// (`compact`) in the same bar.
export function LittoLauncher({
  className,
  compact = false,
}: {
  className?: string;
  compact?: boolean;
}) {
  const { store, state, available } = useLitto();
  const shortcut = useSyncExternalStore(
    noSubscribe,
    () => (isMac() ? "⌘J" : "Ctrl J"),
    () => "Ctrl J",
  );
  if (!available) return null;
  const open = state.expanded;
  const review = state.item?.review
    ? reviewState(state.item.review)
    : undefined;
  const reviewing = !!review?.active;
  // Phones have no room for the concerns pill: the top-bar button carries
  // the count of the current assessment instead.
  const concerns =
    compact && review?.completed && !review.completed.staleAt
      ? review.completed.findings.length
      : 0;
  const label = open
    ? tr("Close Litto assistant")
    : concerns
      ? tr(
          {
            one: "Ask Litto, the assistant. {count} AI concern on this item",
            other: "Ask Litto, the assistant. {count} AI concerns on this item",
          },
          { count: concerns },
        )
      : tr("Ask Litto, the assistant");
  return (
    <Toggle
      pressed={open}
      onPressedChange={() => store!.open({ toggle: true })}
      // Keeps the page's text selection, which travels with the question.
      onMouseDown={(e) => e.preventDefault()}
      aria-keyshortcuts="Meta+J Control+J"
      // The pill's visible words are its name (WCAG 2.5.3); the pressed
      // state says it is open. The icon alone needs a label.
      aria-label={compact ? label : undefined}
      title={tr(open ? "Close Litto  {shortcut}" : "Open Litto  {shortcut}", {
        shortcut,
      })}
      data-litto-launcher
      className={cn(
        pill,
        "group/launcher bg-card text-foreground shadow-(--shadow-border) hover:bg-muted data-pressed:bg-primary data-pressed:text-primary-foreground data-pressed:shadow-none data-pressed:hover:bg-primary",
        compact
          ? "relative size-9 justify-center"
          : "pr-1.5 pl-2.5 max-lg:hidden",
        className,
      )}
    >
      <IntelligenceMark
        mood={reviewing ? "working" : undefined}
        className="size-4 shrink-0 text-foreground group-data-pressed/launcher:text-primary-foreground"
      />
      <span className={cn(compact && "sr-only")}>{tr("Ask Litto")}</span>
      <kbd
        aria-hidden
        className={cn(
          "h-5 items-center rounded-full bg-muted px-1.5 font-mono text-[10.5px] font-medium tracking-[0.04em] text-muted-foreground group-data-pressed/launcher:bg-primary-foreground/15 group-data-pressed/launcher:text-primary-foreground/80",
          compact ? "hidden" : "inline-flex",
        )}
      >
        {shortcut}
      </kbd>
      {concerns > 0 && !open && (
        <span
          aria-hidden
          className="absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-foreground px-1 font-mono text-[10px] font-medium text-background ring-2 ring-background"
        >
          {concerns}
        </span>
      )}
    </Toggle>
  );
}

// The open item's AI assessment at a glance, beside the launcher: how many
// concerns Litto proposed for the current revision. It opens the findings in
// the sheet. A stale assessment says so instead of showing a current count.
export function LittoConcerns({ className }: { className?: string }) {
  const { store, state, available } = useLitto();
  const review = state.item?.review;
  // While the sheet is open it shows the assessment itself.
  if (!available || !review || state.expanded) return null;
  const { completed, active } = reviewState(review);
  if (!completed && !active) return null;
  const show = () => store!.open({ showReview: true });
  const base = cn(
    pill,
    // Phones read the assessment in the sheet; a bare dot would be a riddle.
    "h-7 gap-1.5 px-2.5 text-[12px] text-muted-foreground ring-1 ring-border ring-inset hover:bg-muted hover:text-foreground max-sm:hidden",
    className,
  );
  if (active)
    return (
      <button type="button" onClick={show} className={base} aria-live="polite">
        <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
        <span>{tr("Assessing…")}</span>
      </button>
    );
  const findings = completed!.findings;
  const stale = !!completed!.staleAt;
  const blockers = findings.filter((f) => f.severity === "blocker").length;
  const label = findings.length
    ? tr(
        { one: "{count} AI concern", other: "{count} AI concerns" },
        { count: findings.length },
      )
    : tr("No AI concerns");
  return (
    <button
      type="button"
      onClick={show}
      title={
        stale
          ? tr("Assessed an earlier revision")
          : tr("Proposed by Litto. People decide.")
      }
      className={base}
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          stale
            ? "bg-muted-foreground/50"
            : blockers
              ? "bg-destructive"
              : findings.length
                ? "bg-warning"
                : "bg-success",
        )}
      />
      <span>
        {label}
        {stale && ` · ${tr("earlier revision")}`}
      </span>
    </button>
  );
}
