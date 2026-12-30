import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { cn } from "@lictory/core/lib/utils";
import {
  diffMarkdown,
  type BlockChange,
  type DiffBlock,
} from "@lictory/core/editor/markdown-diff";
import { changedWords, type TextRange } from "@lictory/core/editor/word-diff";
import { Markdown } from "@lictory/platform/components/items/markdown";
import { wordMarks } from "@lictory/platform/components/review/markdown-marks";
import { tr } from "@lictory/core/i18n/text";

// What changed between two specification texts, as people read them: the
// blocks that changed, before and after, with the changed words marked
// inside an edited block (the same presentation as page history). Long
// runs of unchanged text fold away; "Show full text" reads the whole
// result with the changes in place. Presentation only: revisions, merges
// and conflicts stay line based.

export type DiffView = "changes" | "full";

export function SpecDiff({
  before,
  after,
  beforeLabel = tr("Before"),
  afterLabel = tr("After"),
  view: controlled,
  onViewChange,
  className,
  compact = false,
}: {
  before: string;
  after: string;
  beforeLabel?: string;
  afterLabel?: string;
  view?: DiffView;
  onViewChange?: (view: DiffView) => void;
  className?: string;
  // Only the changed blocks, without the count and the view toggle (a
  // suggested change beside the text, which the reader shows in full).
  compact?: boolean;
}) {
  const [own, setOwn] = useState<DiffView>("changes");
  const view = controlled ?? own;
  const setView = onViewChange ?? setOwn;
  const changes = useMemo(() => diffMarkdown(before, after), [before, after]);
  const count = changes.reduce(
    (sum, change) =>
      change.kind === "unchanged"
        ? sum
        : sum + (change.kind === "changed" ? 1 : change.blocks.length),
    0,
  );
  if (compact)
    return (
      <div className={cn("space-y-2", className)}>
        {changes.map((change, index) =>
          change.kind === "unchanged" ? null : (
            <Change
              key={index}
              change={change}
              view="changes"
              first={index === 0}
              last={index === changes.length - 1}
              beforeLabel={beforeLabel}
              afterLabel={afterLabel}
              compact
            />
          ),
        )}
      </div>
    );
  return (
    <div className={cn("space-y-3", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {tr(
            { one: "{count} block changed", other: "{count} blocks changed" },
            { count },
          )}
        </span>
        {count > 0 && controlled === undefined && (
          <DiffViewToggle view={view} onChange={setView} />
        )}
      </div>
      {count === 0 ? (
        <p className="rounded-lg bg-muted/50 p-5 text-sm text-muted-foreground">
          {tr("No text changes.")}
        </p>
      ) : (
        changes.map((change, index) => (
          <Change
            key={index}
            change={change}
            view={view}
            first={index === 0}
            last={index === changes.length - 1}
            beforeLabel={beforeLabel}
            afterLabel={afterLabel}
          />
        ))
      )}
    </div>
  );
}

export function DiffViewToggle({
  view,
  onChange,
}: {
  view: DiffView;
  onChange: (view: DiffView) => void;
}) {
  return (
    <ToggleGroup<DiffView>
      aria-label={tr("Changes or full text")}
      value={[view]}
      onValueChange={([next]) => {
        if (next) onChange(next);
      }}
      deselectable={false}
      className="flex rounded-md bg-muted p-0.5 text-xs"
    >
      {(
        [
          ["changes", tr("Show changes")],
          ["full", tr("Show full text")],
        ] as const
      ).map(([id, label]) => (
        <Toggle
          key={id}
          value={id}
          className="rounded-sm px-2.5 py-0.5 text-muted-foreground focus-ring transition-[background-color,color] duration-150 ease-out outline-none data-pressed:bg-card data-pressed:font-medium data-pressed:text-foreground data-pressed:inset-ring data-pressed:inset-ring-input"
        >
          {label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

function Change({
  change,
  view,
  first,
  last,
  beforeLabel,
  afterLabel,
  compact = false,
}: {
  change: BlockChange;
  view: DiffView;
  first: boolean;
  last: boolean;
  beforeLabel: string;
  afterLabel: string;
  compact?: boolean;
}) {
  if (change.kind === "unchanged") {
    // The full text reads straight through; changes keep one block of
    // context on each side and fold the rest (never a single block).
    const head = first ? [] : change.blocks.slice(0, 1);
    const tail = last ? [] : change.blocks.slice(-1);
    const folded = change.blocks.length - head.length - tail.length;
    if (view === "full" || folded < 2)
      return (
        <div className="px-4 py-1 text-foreground/80">
          <Markdown source={change.source} />
        </div>
      );
    return (
      <div className="space-y-2">
        {head.map((block, i) => (
          <Context key={`h${i}`} block={block} />
        ))}
        <Collapsible className="rounded-lg border border-dashed text-sm">
          <CollapsibleTrigger className="group/fold flex min-h-9 w-full cursor-pointer items-center gap-1.5 rounded-lg px-4 py-2 text-left text-muted-foreground focus-ring outline-none">
            <ChevronRight
              aria-hidden
              className="size-3.5 transition-transform group-data-open/fold:rotate-90"
            />
            {tr(
              {
                one: "{count} unchanged block",
                other: "{count} unchanged blocks",
              },
              { count: folded },
            )}
          </CollapsibleTrigger>
          {/* The padding sits inside: a panel kept for find-in-page still
            takes the space of its own padding while it is closed. */}
          <CollapsiblePanel hiddenUntilFound>
            <div className="px-4 pb-3">
              {change.blocks
                .slice(head.length, change.blocks.length - tail.length)
                .map((block, i) => (
                  <Markdown key={i} source={block.source} />
                ))}
            </div>
          </CollapsiblePanel>
        </Collapsible>
        {tail.map((block, i) => (
          <Context key={`t${i}`} block={block} />
        ))}
      </div>
    );
  }
  const [label, name] =
    change.kind === "changed"
      ? [tr("Edited"), tr("Edited text")]
      : change.kind === "added"
        ? [tr("Added"), tr("Added text")]
        : [tr("Removed"), tr("Removed text")];
  // A group, not a region: a diff holds many of these, and landmarks are
  // for the page's few major parts.
  return (
    <div
      role="group"
      aria-label={name}
      className="overflow-hidden rounded-xl ring-1 ring-foreground/10"
    >
      {!compact && (
        <div className="border-b bg-muted/40 px-4 py-1.5 text-xs font-medium">
          {label}
        </div>
      )}
      {change.kind === "changed" ? (
        <>
          <Side
            blocks={[change.before]}
            kind="removed"
            label={beforeLabel}
            ranges={change.words.before}
            compact={compact}
          />
          <Side
            blocks={[change.after]}
            kind="added"
            label={afterLabel}
            ranges={change.words.after}
            compact={compact}
          />
        </>
      ) : (
        <Side
          blocks={change.blocks}
          kind={change.kind}
          label={change.kind === "added" ? afterLabel : beforeLabel}
          compact={compact}
        />
      )}
    </div>
  );
}

function Context({ block }: { block: DiffBlock }) {
  return (
    <div className="px-4 py-1 text-foreground/80">
      <Markdown source={block.source} />
    </div>
  );
}

function Side({
  blocks,
  kind,
  label,
  ranges,
  compact = false,
}: {
  blocks: DiffBlock[];
  kind: "added" | "removed";
  label: string;
  ranges?: TextRange[];
  compact?: boolean;
}) {
  const marks = useMemo(
    () => (ranges?.length ? [wordMarks(ranges, kind)] : undefined),
    [ranges, kind],
  );
  return (
    <div
      className={cn(
        "relative border-l-2",
        compact ? "py-2 pr-3 pl-8 text-[13px]" : "py-3 pr-5 pl-10",
        kind === "added"
          ? "border-l-success bg-success/5"
          : "border-l-destructive bg-destructive/5",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute font-mono text-sm text-muted-foreground",
          compact ? "top-2 left-3" : "top-3 left-3.5",
        )}
      >
        {kind === "added" ? "+" : "−"}
      </span>
      <p
        className={cn(
          "text-xs font-medium text-muted-foreground",
          compact ? "sr-only" : "mb-1.5",
        )}
      >
        {kind === "added" ? tr("After") : tr("Before")} · {label}
      </p>
      {blocks.map((block, i) => (
        <Markdown key={i} source={block.source} marks={marks} />
      ))}
    </div>
  );
}

// A title change with its changed words marked.
export function TitleDiff({
  before,
  after,
}: {
  before: string;
  after: string;
}) {
  const ranges = useMemo(() => changedWords(before, after), [before, after]);
  if (before === after) return null;
  const marked = (value: string, spans: TextRange[], Tag: "ins" | "del") => {
    const out = [];
    let offset = 0;
    for (const span of spans) {
      out.push(value.slice(offset, span.from));
      out.push(
        <Tag
          key={span.from}
          className={
            Tag === "ins"
              ? "rounded-[3px] bg-success/18 underline decoration-success underline-offset-3"
              : "rounded-[3px] bg-destructive/14 line-through decoration-destructive"
          }
        >
          {value.slice(span.from, span.to)}
        </Tag>,
      );
      offset = span.to;
    }
    out.push(value.slice(offset));
    return out;
  };
  return (
    <p className="text-[13px]">
      <span className="text-muted-foreground">{tr("Title:")} </span>
      {marked(before, ranges.before, "del")}
      <span className="mx-1.5 text-muted-foreground" aria-hidden>
        →
      </span>
      <span className="sr-only"> {tr("changed to")} </span>
      {marked(after, ranges.after, "ins")}
    </p>
  );
}
