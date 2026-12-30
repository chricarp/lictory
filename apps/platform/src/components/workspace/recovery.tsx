import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useZero } from "@rocicorp/zero/react";
import { Copy, Trash2 } from "lucide-react";
import { Button } from "@lictory/ui/button";
import { queries } from "@lictory/zero/queries";
import type { Entities } from "@lictory/core/contracts/optimistic";
import {
  authoredText,
  effectPresent,
  recoveryScope,
  recoveryText,
  type RecoveryEntry,
} from "@lictory/platform/data/recovery";
import {
  forgetKeys,
  keysNaming,
  namesReadable,
  unreadableKeys,
  type Readable,
} from "@lictory/platform/data/forget";
import type { SyncRow } from "@lictory/platform/data/rows";
import { forgetLastProject } from "@lictory/platform/lib/last-project";
import { lastKey } from "@lictory/platform/components/factory/task-choices";
import { forgetDecisions } from "@lictory/platform/components/spaces/blocks/decisions";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useChannels } from "@lictory/platform/components/channels/store";
import { useSpaces } from "@lictory/platform/components/spaces/store";
import {
  sourceText,
  tr,
  msg,
  trServer,
  type Message,
} from "@lictory/core/i18n/text";

// Entries this tab is not waiting for: rejected ones, and those left over from
// an earlier session whose effect is not visible in synchronized data.
export function useRecoveryEntries() {
  const { recovery, view } = useWorkspace();
  const readable = useReadable();
  const entries = useSyncExternalStore(
    recovery.subscribe,
    recovery.snapshot,
    recovery.snapshot,
  );
  const waiting = useMemo(
    () => new Set(view.pending.map((p) => p.mutation.id)),
    [view.pending],
  );
  return useMemo(() => {
    const created = createdHere(entries);
    return entries.filter(
      (e) => !waiting.has(e.id) && namesReadable(e.command, readable, created),
    );
  }, [entries, waiting, readable]);
}

// Text on something whose own creation was not saved either.
const createdHere = (entries: readonly RecoveryEntry[]) =>
  new Set(
    entries.flatMap(({ command }) =>
      command.type === "createWorkItem"
        ? [command.workItemId]
        : command.type === "createProject"
          ? [command.projectId]
          : [],
    ),
  );

function useReadable(): Readable {
  const { directory, projects, items, organization } = useWorkspace();
  const { index, complete: loaded } = useSpaces();
  // Spaces that are off are kept, not gone.
  const complete = loaded && organization.parts.work;
  return useMemo(
    () => ({
      projects: new Set([...directory.projects, ...projects].map((p) => p.id)),
      items: new Set(items.map((i) => i.id)),
      spaces: complete ? new Set(index.spaces.map((s) => s.id)) : null,
      pages: complete ? new Set(index.pageById.keys()) : null,
    }),
    [directory.projects, projects, items, index, complete],
  );
}

// Drops what this browser kept of a project the person has left: at once
// when it goes while Lictory is open, else on their next visit.
export function ForgetWatcher() {
  const { recovery, view, organization, userId, connection, directory, items } =
    useWorkspace();
  const { list: channels } = useChannels();
  const readable = useReadable();
  const ready = connection === "connected" && view.status === "synced";
  const known = useRef(new Map<string, string>());
  const swept = useRef(false);
  useEffect(() => {
    if (!ready) return;
    const gone = new Set<string>();
    for (const [id, projectId] of known.current)
      if (!readable.projects.has(projectId)) gone.add(id).add(projectId);
    known.current = new Map(items.map((i) => [i.id, i.projectId]));
    for (const c of channels)
      if (c.projectId) known.current.set(c.id, c.projectId);
    for (const id of readable.projects) known.current.set(id, id);
    // Later visits need the whole look only once Spaces has loaded.
    if (!gone.size && swept.current) return;
    swept.current = readable.pages !== null;
    forgetDecisions();
    forgetLastProject(organization.id, (key) =>
      directory.projects.some((p) => p.key === key),
    );
    const created = createdHere(recovery.list());
    for (const entry of recovery.list())
      if (!namesReadable(entry.command, readable, created))
        recovery.remove(entry.id);
    try {
      const choose = (keys: string[]) => [
        ...keysNaming(keys, gone),
        ...unreadableKeys(keys, userId, organization.id, readable),
      ];
      forgetKeys(localStorage, choose);
      forgetKeys(sessionStorage, choose);
      const task = lastKey(JSON.stringify([organization.id, userId]));
      const last = localStorage.getItem(task);
      if (last && [...gone].some((id) => last.includes(id)))
        localStorage.removeItem(task);
    } catch {
      // Storage unavailable: nothing was kept.
    }
  }, [
    ready,
    readable,
    items,
    channels,
    directory.projects,
    recovery,
    organization.id,
    userId,
  ]);
  return null;
}

const SETTLE_MS = 3000;

// Stored in English like the server's answers; the list translates both.
const unconfirmed = sourceText(
  msg("This change was not confirmed before the page closed."),
);

// After a reload, entries from the previous session are checked against
// synchronized data once the workspace is connected and complete (Zero sends
// mutations it still holds first). Confirmed effects are dropped silently.
export function RecoveryWatcher() {
  const zero = useZero();
  const { recovery, view, organization, connection } = useWorkspace();
  const { entities: spaceEntities } = useSpaces();
  const entries = useRecoveryEntries();
  const ready = connection === "connected" && view.status === "synced";
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!ready || settled) return;
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [ready, settled]);
  const stale = useMemo(
    () => entries.filter((e) => e.state === "pending"),
    [entries],
  );
  useEffect(() => {
    if (!settled || !stale.length) return;
    let cancelled = false;
    void (async () => {
      for (const entry of stale) {
        let entities: Entities = view.entities;
        const scope = recoveryScope(entry.command);
        if (scope) {
          try {
            const rows = (await zero.run(
              queries.workItem({
                organizationId: organization.id,
                workItemId: scope,
              }),
              { type: "complete" },
            )) as readonly SyncRow[];
            entities = { ...entities };
            for (const row of rows) entities[row.key] = row.data as never;
          } catch {
            continue;
          }
        }
        if (cancelled) return;
        if (effectPresent(entry.command, entities, spaceEntities))
          recovery.remove(entry.id);
        else recovery.reject(entry.id, unconfirmed);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    settled,
    stale,
    view.entities,
    spaceEntities,
    zero,
    organization.id,
    recovery,
  ]);
  return null;
}

const describe: Partial<Record<RecoveryEntry["command"]["type"], Message>> = {
  createProject: msg("New project"),
  createWorkItem: msg("New work item"),
  updateSpecification: msg("Specification edit"),
  createThread: msg("Comment"),
  replyToThread: msg("Reply"),
  commitBranch: msg("Saved version of a proposed change"),
  syncBranch: msg("Update of a proposed change"),
  createPullRequest: msg("Review of a proposed change"),
  createSuggestion: msg("Suggestion"),
  updateSuggestion: msg("Suggestion edit"),
  createSpace: msg("New space"),
  updateSpace: msg("Space details"),
  createPage: msg("New page"),
};

export function RecoveryList({ entries }: { entries: RecoveryEntry[] }) {
  const { recovery } = useWorkspace();
  const [copied, setCopied] = useState<string>();
  if (!entries.length) return null;
  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <p className="font-medium">{tr("Not saved")}</p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {tr(
          "These changes were not applied. Copy the text to try again, or discard it.",
        )}
      </p>
      <ul className="flex flex-col gap-2">
        {entries.map((entry) => {
          const preview = authoredText(entry.command)
            .map((f) => f.text)
            .join(" · ");
          return (
            <li
              key={entry.id}
              className="flex flex-col gap-1.5 rounded-md border bg-muted/40 p-2"
            >
              <div className="flex items-center gap-1">
                <span className="min-w-0 flex-1 truncate text-xs font-medium">
                  {tr(describe[entry.command.type] ?? msg("Change", "noun"))}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={tr("Copy text")}
                  title={copied === entry.id ? tr("Copied") : tr("Copy text")}
                  onClick={() =>
                    void navigator.clipboard
                      ?.writeText(recoveryText(entry.command))
                      .then(() => setCopied(entry.id))
                  }
                >
                  <Copy className="size-3.5" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={tr("Discard")}
                  title={tr("Discard")}
                  onClick={() => recovery.remove(entry.id)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
              <p className="line-clamp-2 text-xs break-words text-muted-foreground">
                {preview}
              </p>
              {entry.error && (
                <p className="text-xs break-words text-destructive">
                  {trServer(entry.error)}{" "}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
