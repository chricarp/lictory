import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { Textarea } from "@ui-sdk/react/textarea";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { inputClass } from "@lictory/ui/input";
import { numberPatch } from "@lictory/platform/lib/patch";
import { patchTone } from "@lictory/platform/components/code/patch-view";
import {
  linesText,
  sameLine,
  sentBackLine,
  type LineComment,
  type SendBack,
  type SentBackLine,
} from "@lictory/platform/components/code/send-back";
import { tr } from "@lictory/core/i18n/text";

// A file's diff a person can comment on: pick a line's number, or drag over
// several (from the keyboard: arrows, Shift to select more, Enter), and say
// what should change right there. Lines wrap, so nothing hides sideways.

type Range = { anchor: number; focus: number };

export function ReviewPatch({
  patch,
  file,
  agentName,
  sendBack,
}: {
  patch: string;
  file: { path: string; previousPath: string | null };
  agentName: string;
  sendBack: SendBack;
}) {
  const hintId = useId();
  const root = useRef<HTMLDivElement>(null);
  const rows = useMemo(
    () =>
      numberPatch(patch).map((line) => ({
        line,
        sent: sentBackLine(line, file),
      })),
    [patch, file],
  );
  const first = rows.findIndex((r) => r.sent);
  const [active, setActive] = useState(first);
  const [range, setRange] = useState<Range | null>(null);
  // The comment being written: a new one about the range, or a saved one.
  const [writing, setWriting] = useState<LineComment | null>(null);
  const dragging = useRef(false);
  const from = range ? Math.min(range.anchor, range.focus) : -1;
  const to = range ? Math.max(range.anchor, range.focus) : -1;

  const picked = (r: Range) =>
    rows
      .slice(Math.min(r.anchor, r.focus), Math.max(r.anchor, r.focus) + 1)
      .flatMap((row) => row.sent ?? []);
  const open = (r: Range) => {
    if (sendBack.full) return;
    setWriting((now) => ({
      id: crypto.randomUUID(),
      path: file.path,
      lines: picked(r),
      // Picking other lines keeps the words.
      text: now?.text ?? "",
    }));
  };
  const focusLine = (index: number) =>
    root.current
      ?.querySelector<HTMLElement>(`[data-diff-line="${index}"]`)
      ?.focus();
  const close = () => {
    setWriting(null);
    setRange(null);
    focusLine(active);
  };
  const step = (index: number, by: 1 | -1) => {
    for (let i = index + by; i >= 0 && i < rows.length; i += by)
      if (rows[i]!.sent) return i;
    return index;
  };

  const positions = useMemo(() => {
    const rowOf = (line: SentBackLine | undefined) =>
      line ? rows.findIndex((r) => r.sent && sameLine(r.sent, line)) : -1;
    const byRow = new Map<number, LineComment[]>();
    for (const comment of sendBack.comments) {
      const row = rowOf(comment.lines.at(-1));
      if (row >= 0) byRow.set(row, [...(byRow.get(row) ?? []), comment]);
    }
    return { byRow, writing: rowOf(writing?.lines.at(-1)) };
  }, [rows, sendBack.comments, writing]);

  return (
    <div
      ref={root}
      role="group"
      aria-label={tr("Diff of {path}", { path: file.path })}
      aria-describedby={hintId}
      className="border-t font-mono text-xs leading-5 [tab-size:4]"
    >
      <span id={hintId} className="sr-only">
        {tr(
          "Arrow keys move between lines, Shift selects more, Enter comments on them.",
        )}
      </span>
      {rows.map(({ line, sent }, index) => {
        const selected = index >= from && index <= to && !!sent;
        const said = positions.byRow.get(index);
        return (
          <Fragment key={index}>
            <div
              className={cn(
                "group/line relative grid grid-cols-[auto_minmax(0,1fr)]",
                patchTone(line.kind),
                selected &&
                  "bg-[color-mix(in_oklab,var(--ring)_16%,transparent)]",
              )}
              onPointerEnter={() => {
                if (!dragging.current || !sent) return;
                setActive(index);
                setRange((r) => r && { ...r, focus: index });
              }}
            >
              {sent ? (
                <button
                  type="button"
                  data-diff-line={index}
                  tabIndex={index === active ? 0 : -1}
                  aria-pressed={selected}
                  aria-label={
                    sent.side === "old"
                      ? tr("Comment on removed line {line}", {
                          line: sent.line,
                        })
                      : line.kind === "add"
                        ? tr("Comment on added line {line}", {
                            line: sent.line,
                          })
                        : tr("Comment on line {line}", { line: sent.line })
                  }
                  className={cn(
                    "relative flex cursor-pointer touch-manipulation border-r text-right text-muted-foreground tabular-nums focus-ring-inset outline-none select-none hover:bg-foreground/8 hover:text-foreground touch:py-1",
                    selected && "bg-info/20 text-foreground",
                  )}
                  onPointerDown={(event) => {
                    if (event.button !== 0 || event.pointerType === "touch")
                      return;
                    dragging.current = true;
                    setActive(index);
                    const start = (r: Range | null): Range =>
                      event.shiftKey && r
                        ? { ...r, focus: index }
                        : { anchor: index, focus: index };
                    setRange(start);
                  }}
                  onClick={(event) => {
                    // The end of a drag is a `pointerup` elsewhere; a click
                    // is one line, the keyboard's Enter or a tap.
                    if (event.detail > 0 && dragging.current) return;
                    const next = selected
                      ? range!
                      : { anchor: index, focus: index };
                    setActive(index);
                    setRange(next);
                    open(next);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      if (range) event.stopPropagation();
                      close();
                      return;
                    }
                    if (event.key !== "ArrowDown" && event.key !== "ArrowUp")
                      return;
                    event.preventDefault();
                    const next = step(
                      index,
                      event.key === "ArrowDown" ? 1 : -1,
                    );
                    setActive(next);
                    setRange(
                      event.shiftKey
                        ? { anchor: range?.anchor ?? index, focus: next }
                        : null,
                    );
                    focusLine(next);
                  }}
                >
                  <span className="min-w-10 pr-2 pl-2 @max-[44rem]/change:hidden">
                    {line.old ?? ""}
                  </span>
                  <span className="min-w-10 pr-2 pl-1">
                    {line.new ?? (
                      <span className="@min-[44rem]/change:hidden">
                        {line.old}
                      </span>
                    )}
                  </span>
                  <span
                    aria-hidden
                    className="absolute top-0.5 -right-2 z-10 grid size-4 place-items-center rounded-sm bg-primary text-primary-foreground opacity-0 group-hover/line:opacity-100"
                  >
                    <Plus className="size-3" />
                  </span>
                </button>
              ) : (
                <span
                  aria-hidden
                  className="flex border-r text-right select-none"
                >
                  <span className="min-w-10 @max-[44rem]/change:hidden" />
                  <span className="min-w-10" />
                </span>
              )}
              <span className="px-3 wrap-anywhere whitespace-pre-wrap touch:py-1">
                {line.text || " "}
              </span>
            </div>
            {said?.map((comment) =>
              comment.id === writing?.id ? null : (
                <SavedComment
                  key={comment.id}
                  comment={comment}
                  onEdit={() => {
                    setRange(null);
                    setWriting(comment);
                  }}
                  onRemove={() => {
                    sendBack.remove(comment.id);
                    focusLine(active);
                  }}
                />
              ),
            )}
            {writing && positions.writing === index && (
              <LineComposer
                key={writing.id}
                comment={writing}
                agentName={agentName}
                pending={sendBack.pending}
                error={sendBack.error}
                several={sendBack.comments.some((c) => c.id !== writing.id)}
                onChange={(text) => setWriting({ ...writing, text })}
                onCancel={close}
                onAdd={() => {
                  sendBack.save(writing);
                  close();
                }}
                onSend={() => void sendBack.sendWith(writing)}
              />
            )}
          </Fragment>
        );
      })}
      <EndDrag
        onEnd={() => {
          if (!dragging.current) return;
          dragging.current = false;
          if (range) open(range);
        }}
      />
    </div>
  );
}

// A drag may end anywhere on the page.
function EndDrag({ onEnd }: { onEnd: () => void }) {
  const end = useRef(onEnd);
  useEffect(() => {
    end.current = onEnd;
  });
  useEffect(() => {
    // After the click the pointer's release also causes.
    const up = () => setTimeout(() => end.current());
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);
  return null;
}

function LineComposer({
  comment,
  agentName,
  pending,
  error,
  several,
  onChange,
  onCancel,
  onAdd,
  onSend,
}: {
  comment: LineComment;
  agentName: string;
  pending: boolean;
  error: string | undefined;
  // Other comments go with it.
  several: boolean;
  onChange: (text: string) => void;
  onCancel: () => void;
  onAdd: () => void;
  onSend: () => void;
}) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  // The whole composer in view, with its buttons, not only its first line.
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
    form.current?.scrollIntoView({ block: "nearest" });
  }, []);
  const lines = linesText(comment.lines);
  const ready = comment.text.trim().length > 0;
  return (
    <form
      ref={form}
      aria-label={tr("Comment on {lines}", { lines })}
      className="scroll-my-14 border-y bg-background p-3 font-sans"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onSend();
      }}
    >
      <label
        htmlFor={id}
        className="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-[13px] font-medium"
      >
        {tr("What should change?")}
        <span className="text-xs font-normal text-muted-foreground">
          {lines.charAt(0).toUpperCase() + lines.slice(1)}
        </span>
      </label>
      <Textarea
        ref={field}
        id={id}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onCancel();
          } else if (
            event.key === "Enter" &&
            (event.metaKey || event.ctrlKey) &&
            ready
          ) {
            event.preventDefault();
            onSend();
          }
        }}
        rows={2}
        autoResize
        maxLength={2_000}
        value={comment.text}
        onValueChange={onChange}
        className={cn(
          inputClass,
          "h-auto min-h-16 resize-none py-2 text-[13px] leading-5",
        )}
      />
      <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5">
        {error && (
          <p role="alert" className="mr-auto text-xs text-destructive">
            {error}
          </p>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          {tr("Cancel")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={!ready}
          onClick={onAdd}
        >
          {tr("Add comment")}
        </Button>
        <Button type="submit" size="sm" disabled={!ready || pending}>
          {pending
            ? tr("Sending…")
            : several
              ? tr("Send all back")
              : tr("Send back to {agent}", { agent: agentName })}
        </Button>
      </div>
    </form>
  );
}

function SavedComment({
  comment,
  onEdit,
  onRemove,
}: {
  comment: LineComment;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <div
      data-line-comment
      className="flex items-start gap-3 border-y bg-background px-3 py-2 font-sans text-[13px]"
    >
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">
          {tr("Your comment on {lines}, not sent yet", {
            lines: linesText(comment.lines),
          })}
        </p>
        <p className="wrap-anywhere whitespace-pre-wrap">{comment.text}</p>
      </div>
      <div className="flex shrink-0 gap-1">
        <Button size="sm" variant="ghost" onClick={onEdit}>
          {tr("Edit")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onRemove}>
          {tr("Remove")}
        </Button>
      </div>
    </div>
  );
}
