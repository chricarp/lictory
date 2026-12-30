import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { ChevronRight, FileDiff, Loader2 } from "lucide-react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Textarea } from "@ui-sdk/react/textarea";
import { callCapability } from "@lictory/core/capabilities/client";
import type { CodePullRequestEntity } from "@lictory/core/code/entities";
import type { CodePullRequestFile } from "@lictory/core/code/provider";
import { Button } from "@lictory/ui/button";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { message, shortSha } from "@lictory/platform/components/code/parts";
import { PatchView } from "@lictory/platform/components/code/patch-view";
import { ReviewPatch } from "@lictory/platform/components/code/review-patch";
import { type SendBack } from "@lictory/platform/components/code/send-back";
import { tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

type Files = {
  headSha: string;
  files: (CodePullRequestFile & { truncated: boolean })[];
};
type ChangedFile = Files["files"][number];

// The files of the commit the pull request is at. When commits arrive, they
// are read again and the page says so: what is on screen is what the person
// approves.
export function useFiles(pr: CodePullRequestEntity) {
  const { organization } = useWorkspace();
  const [files, setFiles] = useState<Files | null>(null);
  const [reloading, setReloading] = useState(false);
  // The commit the last answer was asked for.
  const [answered, setAnswered] = useState<string>();
  const [failure, setFailure] = useState<string>();
  // The commit that was on screen when a newer one arrived.
  const [moved, setMoved] = useState(false);
  const latest = useRef(0);
  const read = () => {
    const request = ++latest.current;
    const answer = (then: () => void) => {
      if (request !== latest.current) return;
      then();
      setAnswered(pr.headSha);
      setReloading(false);
    };
    void callCapability<Files>("getCodePullRequestFiles", {
      organizationId: organization.id,
      pullRequestId: pr.id,
    }).then(
      (next) =>
        answer(() => {
          if (files && files.headSha !== next.headSha) setMoved(true);
          setFiles(next);
          setFailure(undefined);
        }),
      (error: unknown) => answer(() => setFailure(message(error))),
    );
  };
  const load = () => {
    setReloading(true);
    read();
  };
  const busy = reloading || answered !== pr.headSha;
  const follow = useEffectEvent(read);
  // Opening the change is asking for its files; a new head asks again.
  useEffect(() => follow(), [pr.id, pr.headSha]);
  return {
    files: files?.files,
    // The commit on screen, once it is the pull request's.
    shown:
      !busy && !failure && files?.headSha === pr.headSha ? files.headSha : null,
    busy,
    error: busy ? undefined : failure,
    moved,
    load,
  };
}

// More files than this start folded, so the page stays quick to scan.
const OPEN_FILES = 12;

export function FilesChanged({
  files: { files, shown, busy, error, moved, load },
  pr,
  agentName,
  sendBack,
}: {
  files: ReturnType<typeof useFiles>;
  pr: CodePullRequestEntity;
  agentName: string;
  // Null where nobody can be asked to change it.
  sendBack: SendBack | null;
}) {
  const id = useId();
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const isOpen = (path: string) =>
    opened.has(path) ||
    (!folded.has(path) && (files?.length ?? 0) <= OPEN_FILES);
  const toggle = (path: string, open: boolean) => {
    const change = (into: boolean) => (set: ReadonlySet<string>) => {
      const next = new Set(set);
      if (into) next.add(path);
      else next.delete(path);
      return next;
    };
    setOpened(change(open));
    setFolded(change(!open));
  };
  const added = files?.reduce((n, f) => n + f.additions, 0) ?? 0;
  const removed = files?.reduce((n, f) => n + f.deletions, 0) ?? 0;
  return (
    <section aria-label={tr("Files changed")} className="space-y-3">
      {!files && !error && (
        <p
          role="status"
          className="flex items-center gap-2 text-[13px] text-muted-foreground"
        >
          <Loader2 aria-hidden className="size-3.5 animate-spin" />
          {tr("Reading the files of {commit}…", {
            commit: shortSha(pr.headSha),
          })}
        </p>
      )}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 rounded-xl bg-destructive/6 px-4 py-3 text-[13px] shadow-(--shadow-border)"
        >
          <span className="min-w-0 flex-1 basis-60">
            <span className="font-medium">
              {tr("The files could not be read.")}
            </span>{" "}
            {error}
          </span>
          <Button size="sm" variant="secondary" onClick={load} disabled={busy}>
            {tr("Try again")}
          </Button>
        </div>
      )}
      {files && !shown && !error && !busy && (
        <p
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-xl bg-warning/8 px-4 py-2.5 text-[13px] shadow-(--shadow-border)"
        >
          <span className="min-w-0 flex-1 basis-60">
            {rich("New commits arrived: these files are not {commit}.", {
              commit: (
                <code className="font-mono text-xs">
                  {shortSha(pr.headSha)}
                </code>
              ),
            })}
          </span>
          <Button size="sm" variant="secondary" onClick={load} disabled={busy}>
            {busy ? tr("Reading…") : tr("Read them again")}
          </Button>
        </p>
      )}
      {shown && moved && (
        <p
          role="status"
          className="rounded-xl bg-ring/8 px-4 py-2.5 text-[13px] shadow-(--shadow-border)"
        >
          {rich(
            "New commits arrived while you were reading. This now shows {commit}.",
            {
              commit: (
                <code className="font-mono text-xs">{shortSha(shown)}</code>
              ),
            },
          )}
        </p>
      )}
      {files && (
        <nav
          aria-label={tr("Changed files")}
          className="rounded-xl bg-card shadow-(--shadow-border)"
        >
          <p className="flex h-10 items-center gap-2 px-3.5 text-[13px] font-semibold">
            <FileDiff
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
            {tr(
              { one: "{count} file", other: "{count} files" },
              { count: files.length },
            )}
            <Counts additions={added} deletions={removed} />
          </p>
          {files.length > 1 && (
            <ul className="max-h-64 overflow-y-auto border-t py-1">
              {files.map((f, index) => (
                <li key={f.path}>
                  <button
                    type="button"
                    onClick={() => {
                      toggle(f.path, true);
                      requestAnimationFrame(() =>
                        document
                          .getElementById(`${id}-${index}`)
                          ?.scrollIntoView({ block: "start" }),
                      );
                    }}
                    className="flex min-h-7 w-full items-center gap-2 px-3.5 py-1 text-left font-mono text-xs focus-ring-inset outline-none hover:bg-muted/60"
                  >
                    <FilePath file={f} />
                    <Counts additions={f.additions} deletions={f.deletions} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </nav>
      )}
      {files && (
        <ul className="space-y-3">
          {files.map((f, index) => (
            <li
              key={f.path}
              id={`${id}-${index}`}
              className="scroll-mt-3 rounded-xl border border-border/70 bg-card"
            >
              <Collapsible
                open={isOpen(f.path)}
                onOpenChange={(open) => toggle(f.path, open)}
              >
                <CollapsibleTrigger className="group sticky top-0 z-20 flex min-h-10 w-full items-center gap-2 rounded-t-[calc(var(--radius-xl)-1px)] bg-card px-3 py-2 text-left font-mono text-xs focus-ring-inset outline-none not-data-open:rounded-b-[calc(var(--radius-xl)-1px)] hover:bg-muted">
                  <ChevronRight
                    aria-hidden
                    className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-open:rotate-90"
                  />
                  <FilePath file={f} />
                  <Counts additions={f.additions} deletions={f.deletions} />
                </CollapsibleTrigger>
                <CollapsiblePanel className="overflow-clip rounded-b-[calc(var(--radius-xl)-1px)]">
                  {!f.patch ? (
                    <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                      {f.truncated
                        ? tr(
                            "Too large to show here. Open it on the code host.",
                          )
                        : tr("No text to compare.")}
                    </p>
                  ) : sendBack ? (
                    <ReviewPatch
                      patch={f.patch}
                      file={f}
                      agentName={agentName}
                      sendBack={sendBack}
                    />
                  ) : (
                    <PatchView
                      patch={f.patch}
                      label={tr("Diff of {path}", { path: f.path })}
                    />
                  )}
                </CollapsiblePanel>
              </Collapsible>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// The name leads; the folder gives way when there is no room.
function FilePath({ file }: { file: ChangedFile }) {
  const cut = file.path.lastIndexOf("/") + 1;
  const before = file.previousPath ? `${file.previousPath} → ` : "";
  return (
    <span className="flex min-w-0 flex-1" title={file.path}>
      {/* Two pieces to the eye, one path to a screen reader. */}
      <span className="sr-only">{before + file.path}</span>
      <span aria-hidden className="min-w-0 truncate text-muted-foreground">
        {before + file.path.slice(0, cut)}
      </span>
      <span aria-hidden className="shrink-0 font-medium">
        {file.path.slice(cut)}
      </span>
    </span>
  );
}

function Counts({
  additions,
  deletions,
}: {
  additions: number;
  deletions: number;
}) {
  return (
    <span className="ml-auto flex shrink-0 gap-1.5 font-mono text-xs font-normal tabular-nums">
      {additions > 0 && <span className="text-success">+{additions}</span>}
      {deletions > 0 && <span className="text-destructive">−{deletions}</span>}
    </span>
  );
}

// What should change, in one place under the files: the note and every
// comment on a line go back to the agent together.
export function SendBackBar({
  agentName,
  sendBack,
  seed,
}: {
  agentName: string;
  sendBack: SendBack;
  seed?: string;
}) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const { note, comments, setNote, pending, error } = sendBack;
  const start = useEffectEvent(() => {
    if (!seed) return;
    if (!note) setNote(seed);
    field.current?.focus();
  });
  useEffect(() => start(), []);
  const ready = Boolean(note.trim()) || comments.length > 0;
  return (
    <form
      aria-label={tr("Send back")}
      data-send-back
      className="sticky bottom-0 z-30 border-t bg-background px-4 py-3 sm:px-6"
      onSubmit={(event) => {
        event.preventDefault();
        void sendBack.send();
      }}
    >
      <div className="mx-auto max-w-6xl">
        <div className="flex items-end gap-2 rounded-2xl border border-input bg-card p-1.5 pl-3 shadow-xs transition-shadow focus-within:border-primary/60 focus-within:ring-3 focus-within:ring-primary/10">
          <label htmlFor={id} className="sr-only">
            {tr("What should change?")}
          </label>
          <Textarea
            ref={field}
            id={id}
            rows={1}
            autoResize
            maxLength={4_000}
            value={note}
            onValueChange={setNote}
            placeholder={
              comments.length
                ? tr("Anything else? (optional)")
                : tr("What should {agent} change?", { agent: agentName })
            }
            className="max-h-40 min-h-8 flex-1 resize-none bg-transparent py-1.5 text-[13px] leading-5 outline-none touch:text-base"
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void sendBack.send();
              }
            }}
          />
          <Button type="submit" disabled={!ready || pending}>
            {pending
              ? tr("Sending…")
              : comments.length
                ? tr(
                    {
                      one: "Send back {count} comment",
                      other: "Send back {count} comments",
                    },
                    { count: comments.length },
                  )
                : tr("Send back")}
          </Button>
        </div>
        {error && (
          <p role="alert" className="mt-1.5 px-1 text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}
