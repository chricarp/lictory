import { useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import { Input } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";
import {
  mergeBase,
  mergeSnapshot,
  type MergeChunk,
  type Snapshot,
} from "@lictory/core/contracts/merge";
import { Button } from "@lictory/ui/button";
import { RevisionDiff } from "@lictory/ui/diff";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { popupContainer } from "@lictory/ui/popup";
import { BreakdownProposal } from "@lictory/platform/components/review/breakdown-proposal";
import {
  ErrorMessage,
  field,
  lineLabel,
  lineName,
  useAction,
  useBranchData,
  type Branch,
} from "@lictory/platform/components/review/branch/shared";
import { tr } from "@lictory/core/i18n/text";

export function ConflictResolver({
  base,
  ours,
  theirs,
  onResolve,
  onCancel,
  pending,
  action,
  oursLabel = tr("Your changes"),
  theirsLabel = tr("Current changes"),
}: {
  oursLabel?: string;
  theirsLabel?: string;
  base: Snapshot;
  ours: Snapshot;
  theirs: Snapshot;
  onResolve: (snapshot: Snapshot) => void;
  onCancel: () => void;
  pending: boolean;
  action: string;
}) {
  const result = useMemo(
    () => mergeSnapshot(base, ours, theirs),
    [base, ours, theirs],
  );
  const [title, setTitle] = useState(result.title);
  const [breakdownSide, setBreakdownSide] = useState<"ours" | "theirs" | null>(
    null,
  );
  const [choices, setChoices] = useState<Record<number, string[]>>({});
  const conflicts = result.chunks.flatMap((chunk, i) =>
    "lines" in chunk ? [] : [{ chunk, i }],
  );
  const complete =
    conflicts.every(({ i }) => choices[i] !== undefined) &&
    (!result.decompositionConflict || breakdownSide !== null) &&
    title.trim().length > 0;
  return (
    <section className="space-y-4 rounded-lg border border-warning/40 bg-card p-4">
      <h2 className="text-base font-semibold">{tr("Resolve changes")}</h2>
      <p className="text-sm text-muted-foreground">
        {tr(
          "Pick what to keep for each conflict; other edits are already combined.",
        )}
      </p>
      {result.titleConflict ? (
        <div className="space-y-2">
          <p className="text-sm">
            {tr("Title conflict · base: {base}", { base: base.title })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setTitle(ours.title)}>
              {tr("Use my title")}
            </Button>
            <Button variant="secondary" onClick={() => setTitle(theirs.title)}>
              {tr("Use their title")}
            </Button>
          </div>
          <Input
            aria-label={tr("Resolved title")}
            className={`${field} h-8`}
            value={title}
            onValueChange={(value) => setTitle(value)}
          />
        </div>
      ) : (
        <p className="text-sm font-medium">{tr("Title: {title}", { title })}</p>
      )}
      {conflicts.map(({ chunk, i }, n) => (
        <ConflictChunk
          key={i}
          chunk={chunk}
          number={n + 1}
          value={choices[i]}
          oursLabel={oursLabel}
          theirsLabel={theirsLabel}
          onChange={(value) => setChoices((c) => ({ ...c, [i]: value }))}
        />
      ))}
      {result.decompositionConflict && (
        <div className="space-y-2 rounded-md border p-3">
          <p className="text-sm font-medium">
            {tr(
              "Both sides changed the proposed breakdown. Choose one to keep.",
            )}
          </p>
          <div className="flex gap-2">
            <Button
              variant={breakdownSide === "ours" ? "primary" : "secondary"}
              onClick={() => setBreakdownSide("ours")}
            >
              {tr("Keep {version}", { version: oursLabel })}
            </Button>
            <Button
              variant={breakdownSide === "theirs" ? "primary" : "secondary"}
              onClick={() => setBreakdownSide("theirs")}
            >
              {theirsLabel === tr("Current specification")
                ? tr("Keep current specification")
                : tr("Keep {version}", { version: theirsLabel })}
            </Button>
          </div>
          <BreakdownProposal
            proposals={
              (breakdownSide === "theirs"
                ? theirs.proposedChildren
                : ours.proposedChildren) ?? []
            }
          />
        </div>
      )}
      {!conflicts.length && (
        <RevisionDiff before={ours.content} after={result.content} />
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {tr("Cancel")}
        </Button>
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() =>
            onResolve({
              title: theirs.title,
              content: theirs.content,
              proposedChildren: theirs.proposedChildren ?? [],
            })
          }
        >
          {tr("Discard my changes")}
        </Button>
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() =>
            onResolve({
              title: ours.title,
              content: ours.content,
              proposedChildren: ours.proposedChildren ?? [],
            })
          }
        >
          {tr("Keep all my changes")}
        </Button>
        <Button
          disabled={pending || !complete}
          onClick={() =>
            onResolve({
              title,
              proposedChildren: result.decompositionConflict
                ? ((breakdownSide === "theirs"
                    ? theirs.proposedChildren
                    : ours.proposedChildren) ?? [])
                : result.proposedChildren,
              content: result.chunks
                .flatMap((c, i) => ("lines" in c ? c.lines : choices[i]!))
                .join("\n"),
            })
          }
        >
          {action}
        </Button>
      </div>
    </section>
  );
}

function ConflictChunk({
  chunk,
  number,
  value,
  onChange,
  oursLabel,
  theirsLabel,
}: {
  oursLabel: string;
  theirsLabel: string;
  chunk: Exclude<MergeChunk, { lines: string[] }>;
  number: number;
  value: string[] | undefined;
  onChange: (value: string[]) => void;
}) {
  return (
    <div className="space-y-2 rounded-md border p-3">
      <h3 className="text-sm font-medium">
        {tr("Conflict {number}", { number })}
      </h3>
      <div className="grid gap-3 md:grid-cols-3">
        {(
          [
            [tr("Base"), chunk.base],
            [oursLabel, chunk.ours],
            [theirsLabel, chunk.theirs],
          ] as const
        ).map(([label, lines]) => (
          <div key={label}>
            <p className="mb-1 text-xs font-medium text-muted-foreground">
              {label}
            </p>
            <pre className="overflow-auto rounded-md bg-muted/40 p-2 text-xs whitespace-pre-wrap">
              {lines.length ? lines.join("\n") : tr("(removed)")}
            </pre>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          onClick={() => onChange(chunk.ours)}
        >
          {tr("Keep mine")}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => onChange(chunk.theirs)}
        >
          {tr("Keep theirs")}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => onChange([...chunk.ours, ...chunk.theirs])}
        >
          {tr("Keep both")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onChange(value ?? chunk.ours)}
        >
          {tr("Merge manually")}
        </Button>
      </div>
      {value !== undefined && (
        <Textarea
          aria-label={tr("Resolved conflict {number}", { number })}
          className={`${field} font-mono`}
          rows={4}
          value={value.join("\n")}
          onValueChange={(text) => onChange(text ? text.split("\n") : [])}
        />
      )}
    </div>
  );
}

export function SyncBranch({
  source,
  targets,
  disabled,
}: {
  source: Branch;
  targets: Branch[];
  disabled: boolean;
}) {
  const { commits, item } = useBranchData();
  const { run, error, pending } = useAction();
  const [targetId, setTargetId] = useState(
    targets.find((b) => b.name === "main")?.id ?? targets[0]?.id ?? "",
  );
  const [resolving, setResolving] = useState(false);
  const target = targets.find((b) => b.id === targetId),
    ours = commits.find((c) => c.id === source.headId),
    theirs = commits.find((c) => c.id === target?.headId);
  const base = target
    ? mergeBase(commits, source.headId, target.headId)
    : undefined;
  const sync = (snapshot?: Snapshot) => {
    if (target)
      void run(
        {
          type: "syncBranch",
          workItemId: item.id,
          branchId: source.id,
          targetId: target.id,
          sourceHeadId: source.headId,
          targetHeadId: target.headId,
          ...snapshot,
        },
        () => setResolving(false),
      );
  };
  return (
    <div className="mt-2 space-y-2">
      <ErrorMessage message={error} />
      <DropdownSelect
        aria-label={tr("Bring in text from")}
        className="w-full"
        value={targetId}
        disabled={disabled}
        onValueChange={(value) => setTargetId(value)}
      >
        {targets.map((b) => (
          <DropdownSelectOption key={b.id} value={b.id}>
            {lineLabel(b)}
          </DropdownSelectOption>
        ))}
      </DropdownSelect>
      <Dialog
        open={resolving && Boolean(ours && theirs)}
        onOpenChange={setResolving}
        container={popupContainer()}
      >
        <DialogTrigger
          disabled={
            disabled || pending || !target || target.headId === source.headId
          }
          render={<Button size="sm" variant="secondary" />}
        >
          {tr("Compare & update")}
        </DialogTrigger>
        <DialogContent className="fixed inset-0 z-50 block h-auto max-h-none w-auto overflow-y-auto rounded-none bg-background/95 p-4 text-sm text-foreground shadow-none outline-none md:p-12">
          <DialogTitle className="sr-only">
            {tr("Update {source} from {target}", {
              source: source.name,
              target: lineName(target),
            })}
          </DialogTitle>
          <div className="mx-auto max-w-5xl">
            {/* The page behind is inert while this is open: a refused update
                explains itself here, where the person is working. */}
            <div className="mb-3 empty:mb-0">
              <ErrorMessage message={error} />
            </div>
            {ours && theirs && (
              <ConflictResolver
                key={`${ours.id}:${theirs.id}`}
                base={base ?? { title: "", content: "" }}
                ours={ours}
                theirs={theirs}
                pending={pending}
                action={tr("Save the update")}
                oursLabel={source.name}
                theirsLabel={lineLabel(target)}
                onCancel={() => setResolving(false)}
                onResolve={sync}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
