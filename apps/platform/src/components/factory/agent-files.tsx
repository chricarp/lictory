import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Download, FileText, Loader2, X } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import { cn } from "@lictory/core/lib/utils";
import {
  filePath,
  imageType,
  MAX_FILE,
  MAX_START_FILES,
  MOST_MESSAGE_FILES,
} from "@lictory/machine-protocol/files";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { errorText, intlLocale, tr, trServer } from "@lictory/core/i18n/text";

// Files a person gives an agent with their words. Each is uploaded when it
// is attached and kept with the draft, so an unfinished message still has
// them after a reload and wherever else the same draft is open.

type DraftFile = {
  key: string;
  name: string;
  size: number;
  // Once uploaded.
  id?: string;
  failed?: boolean;
  // Of a picture, in the tab it was attached in.
  preview?: string;
};

const MB = 2 ** 20;
const none: readonly DraftFile[] = [];
const drafts = new Map<string, readonly DraftFile[]>();
// Drafts whose earlier files were attached already.
const copied = new Set<string>();
const listeners = new Set<() => void>();
const storageKey = (draftKey: string) => `lictory:files:${draftKey}`;

function stored(draftKey: string): readonly DraftFile[] {
  try {
    const value: unknown = JSON.parse(
      sessionStorage.getItem(storageKey(draftKey)) ?? "[]",
    );
    return Array.isArray(value) ? (value as DraftFile[]) : none;
  } catch {
    return none;
  }
}
function filesOf(draftKey: string) {
  let files = drafts.get(draftKey);
  if (!files) drafts.set(draftKey, (files = stored(draftKey)));
  return files;
}
function change(
  draftKey: string,
  next: (files: readonly DraftFile[]) => readonly DraftFile[],
) {
  const files = next(filesOf(draftKey));
  drafts.set(draftKey, files);
  try {
    const kept = files.flatMap(({ key, name, size, id }) =>
      id ? [{ key, name, size, id }] : [],
    );
    if (kept.length)
      sessionStorage.setItem(storageKey(draftKey), JSON.stringify(kept));
    else sessionStorage.removeItem(storageKey(draftKey));
  } catch {
    // Storage may be unavailable; this tab still has them.
  }
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

async function upload(organizationId: string, file: File) {
  const query = new URLSearchParams({ organizationId, name: file.name });
  const response = await fetch(`/api/factory/files?${query}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: file,
  });
  const body = (await response.json().catch(() => null)) as {
    id?: string;
    name?: string;
    error?: string | { message?: string };
  } | null;
  if (!response.ok || !body?.id) {
    const refusal =
      typeof body?.error === "string" ? body.error : body?.error?.message;
    throw new Error(
      refusal
        ? trServer(refusal)
        : tr("{file} could not be uploaded. Try again.", { file: file.name }),
    );
  }
  return { id: body.id, name: body.name ?? file.name };
}

export type AgentFiles = ReturnType<typeof useAgentFiles>;

type SentFile = { id: string; jobId: string; name: string };

// `earlier`: files of an earlier session to send again. A file belongs to
// one session, so they are attached anew.
export function useAgentFiles(draftKey: string, earlier?: readonly SentFile[]) {
  const { organization } = useWorkspace();
  const organizationId = organization.id;
  const files = useSyncExternalStore(subscribe, () => filesOf(draftKey));
  const [problem, setProblem] = useState<string>();

  const add = useCallback(
    (chosen: readonly File[]) => {
      let { length } = filesOf(draftKey);
      let size = filesOf(draftKey).reduce((sum, f) => sum + f.size, 0);
      setProblem(undefined);
      for (const file of chosen) {
        const refusal =
          file.size > MAX_FILE
            ? tr("{file} is too large. Files can be up to {size} MB each.", {
                file: file.name,
                size: MAX_FILE / MB,
              })
            : !file.size
              ? tr("{file} is empty.", { file: file.name })
              : length >= MOST_MESSAGE_FILES
                ? tr("Send up to {limit} files at once.", {
                    limit: MOST_MESSAGE_FILES,
                  })
                : size + file.size > MAX_START_FILES
                  ? tr("Send up to {size} MB at once.", {
                      size: MAX_START_FILES / MB,
                    })
                  : undefined;
        if (refusal) {
          setProblem(refusal);
          continue;
        }
        length++;
        size += file.size;
        const key = crypto.randomUUID();
        change(draftKey, (now) => [
          ...now,
          {
            key,
            name: file.name,
            size: file.size,
            ...(imageType(file.name) && {
              preview: URL.createObjectURL(file),
            }),
          },
        ]);
        void upload(organizationId, file).then(
          (done) => {
            // Taken away while it was on its way.
            if (!filesOf(draftKey).some((f) => f.key === key))
              return discard(organizationId, done.id);
            change(draftKey, (now) =>
              now.map((f) => (f.key === key ? { ...f, ...done } : f)),
            );
          },
          (error: unknown) => {
            change(draftKey, (now) =>
              now.map((f) => (f.key === key ? { ...f, failed: true } : f)),
            );
            setProblem(
              errorText(
                error,
                tr("{file} could not be uploaded. Try again.", {
                  file: file.name,
                }),
              ),
            );
          },
        );
      }
    },
    [draftKey, organizationId],
  );
  const [again] = useState(earlier);
  const [copying, setCopying] = useState(
    () =>
      !!earlier?.length && !copied.has(draftKey) && !filesOf(draftKey).length,
  );
  useEffect(() => {
    if (!again?.length || copied.has(draftKey) || filesOf(draftKey).length)
      return;
    copied.add(draftKey);
    void Promise.all(
      again.map(async ({ jobId, id, name }) => {
        const response = await fetch(filePath(jobId, id));
        if (!response.ok) throw new Error();
        return new File([await response.blob()], name);
      }),
    )
      .then(add, () =>
        setProblem(
          tr("The earlier files are gone. Attach them again if needed."),
        ),
      )
      .finally(() => setCopying(false));
  }, [again, draftKey, add]);
  const remove = (file: DraftFile) => {
    change(draftKey, (now) => now.filter((f) => f.key !== file.key));
    if (file.preview) URL.revokeObjectURL(file.preview);
    if (file.id) discard(organizationId, file.id);
    setProblem(undefined);
  };
  return {
    files,
    problem,
    // What to send, and whether it is all there.
    ids: files.flatMap((f) => f.id ?? []),
    ready: !copying && files.every((f) => f.id),
    add,
    remove,
    // They were sent; `restore` takes them back when they were not.
    clear: () => change(draftKey, () => none),
    restore: (sent: readonly DraftFile[]) =>
      change(draftKey, (now) => [...sent, ...now]),
  };
}

// The server forgets unsent files by itself after a day.
const discard = (organizationId: string, fileId: string) =>
  void callCapability("removeAgentFile", { organizationId, fileId }).catch(
    () => undefined,
  );

const sizeOf = (bytes: number) =>
  bytes < MB
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / MB).toLocaleString(intlLocale(), {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      })} MB`;

export function DraftFiles({
  files: { files, remove },
  disabled,
}: {
  files: AgentFiles;
  disabled?: boolean;
}) {
  if (!files.length) return null;
  return (
    <ul
      aria-label={tr("Files to send")}
      className="flex flex-wrap items-start gap-1.5 px-3 pt-1 pb-1"
    >
      {files.map((file) => (
        <li
          key={file.key}
          data-draft-file={
            file.id ? "uploaded" : file.failed ? "failed" : "uploading"
          }
          className={cn(
            "flex h-10 max-w-60 min-w-0 items-center gap-2 rounded-lg bg-muted py-1 pr-1 pl-1 text-xs",
            file.failed && "text-destructive",
          )}
        >
          <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-md bg-card text-muted-foreground">
            {!file.id && !file.failed ? (
              <Loader2
                aria-hidden
                className="size-3.5 animate-spin motion-reduce:animate-none"
              />
            ) : file.preview ? (
              <img
                src={file.preview}
                alt=""
                className="size-full object-cover"
              />
            ) : (
              <FileText aria-hidden className="size-3.5" />
            )}
          </span>
          <span className="min-w-0">
            <span className="block truncate font-medium">{file.name}</span>
            <span
              className={cn(
                "block",
                file.failed ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {file.id
                ? sizeOf(file.size)
                : file.failed
                  ? tr("Not uploaded")
                  : tr("Uploading…")}
            </span>
          </span>
          <button
            type="button"
            aria-label={tr("Remove {file}", { file: file.name })}
            disabled={disabled}
            onClick={() => remove(file)}
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground focus-ring outline-none hover:bg-card hover:text-foreground"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}

// The files behind a person's message: pictures to look at, the rest to
// download.
export function SentFiles({ files }: { files: readonly SentFile[] }) {
  if (!files.length) return null;
  return (
    <ul
      aria-label={tr("Files sent along")}
      className="mt-2 flex flex-wrap gap-1.5"
    >
      {files.map((file) => {
        const href = filePath(file.jobId, encodeURIComponent(file.id));
        return (
          <li key={file.id} className="max-w-full min-w-0">
            {imageType(file.name) ? (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="block overflow-hidden rounded-lg border bg-card focus-ring outline-none"
              >
                <img
                  src={href}
                  alt={file.name}
                  loading="lazy"
                  className="block h-28 max-w-full min-w-16 object-contain"
                />
              </a>
            ) : (
              <a
                href={href}
                download={file.name}
                className="inline-flex max-w-full items-center gap-2 rounded-md bg-card px-2.5 py-1.5 text-xs font-medium wrap-anywhere underline-offset-2 focus-ring outline-none hover:underline"
              >
                <Download className="size-3.5 shrink-0" aria-hidden />
                {file.name}
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
