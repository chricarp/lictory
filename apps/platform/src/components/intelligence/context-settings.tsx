import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "@lictory/platform/lib/navigation";
import {
  Archive,
  BookOpen,
  FileText,
  History,
  Loader2,
  NotebookPen,
  RotateCcw,
  Upload,
} from "lucide-react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { cn } from "@lictory/core/lib/utils";
import { relativeTime } from "@lictory/core/lib/work-items";
import { directoryName } from "@lictory/core/contracts/protocol";
import {
  ACCEPT_CONTEXT_DOCUMENTS,
  CONTEXT_PROMPT_BUDGET,
  MAX_CONTEXT_CONTENT,
  MAX_CONTEXT_DOCUMENT_SIZE,
  MAX_CONTEXT_TITLE,
  type ContextEntrySummary,
  type ContextTarget,
  type ContextVersionSummary,
} from "@lictory/core/intelligence/shared";
import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { Badge } from "@lictory/ui/primitives";
import { StateIllustration } from "@lictory/ui/state-illustration";
import { MarkdownEditor } from "@lictory/platform/components/editor/markdown-editor";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Markdown } from "@lictory/platform/components/items/markdown";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  InlineError,
  SettingsList,
  SettingsSection,
} from "@lictory/platform/components/workspace/settings-section";
import { errorText, intlLocale, tr, trServer } from "@lictory/core/i18n/text";

type Listing = {
  canManage: boolean;
  manageableProjectIds?: string[];
  entries: ContextEntrySummary[];
};
export type ContextPin =
  { scope: "organization" } | { scope: "project"; projectId: string };

const targetKey = (t: ContextTarget) =>
  t.scope === "organization"
    ? "organization"
    : t.scope === "project"
      ? `project:${t.projectId}`
      : `team:${t.teamId}`;
const targetOf = (key: string): ContextTarget => {
  const [scope, id] = key.split(":");
  return scope === "project"
    ? { scope: "project", projectId: id! }
    : scope === "team"
      ? { scope: "team", teamId: id! }
      : { scope: "organization" };
};
const entryTarget = (e: ContextEntrySummary): ContextTarget =>
  e.scope === "project"
    ? { scope: "project", projectId: e.projectId! }
    : e.scope === "team"
      ? { scope: "team", teamId: e.teamId! }
      : { scope: "organization" };
const inTarget = (e: ContextEntrySummary, t: ContextTarget) =>
  targetKey(entryTarget(e)) === targetKey(t);
const chars = (n: number) => n.toLocaleString(intlLocale());

function useContextApi() {
  const { organization } = useWorkspace();
  const base = `/api/organizations/${encodeURIComponent(organization.id)}/intelligence-context`;
  const [listing, setListing] = useState<Listing>();
  const [loadError, setLoadError] = useState("");
  const load = useCallback(async () => {
    const response = await fetch(base, { cache: "no-store" });
    const body = (await response.json().catch(() => ({}))) as Listing & {
      error?: string;
    };
    if (!response.ok)
      throw new Error(
        body.error
          ? trServer(body.error)
          : tr("Lictory Intelligence Context could not be loaded."),
      );
    return body;
  }, [base]);
  const reload = useCallback(
    () =>
      load()
        .then((l) => {
          setListing(l);
          setLoadError("");
        })
        .catch((e: unknown) =>
          setLoadError(
            errorText(
              e,
              tr("Lictory Intelligence Context could not be loaded."),
            ),
          ),
        ),
    [load],
  );
  useEffect(() => {
    void reload();
  }, [reload]);
  const send = async (fields: Record<string, string | File | undefined>) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields))
      if (v !== undefined) form.append(k, v);
    const response = await fetch(base, { method: "POST", body: form });
    const body = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    if (!response.ok)
      throw new Error(
        body?.error ? trServer(body.error) : tr("The change was not saved."),
      );
    await reload();
  };
  const history = async (entryId: string) => {
    const response = await fetch(`${base}/${encodeURIComponent(entryId)}`, {
      cache: "no-store",
    });
    const body = (await response.json()) as {
      versions?: ContextVersionSummary[];
      error?: string;
    };
    if (!response.ok || !body.versions)
      throw new Error(
        body.error ? trServer(body.error) : tr("History could not be loaded."),
      );
    return body.versions;
  };
  return { listing, loadError, send, history };
}

// Lictory Intelligence Context: knowledge administrators give Lictory
// Intelligence. Organization settings can switch between the organization,
// any project and any team; project settings offer the project and its teams.
export function IntelligenceContextSection({ pinned }: { pinned: ContextPin }) {
  const { projects, delivery, directory } = useWorkspace();
  const api = useContextApi();
  const params = useSearchParams();
  const linked = params.get("context");
  const pinnedProject =
    pinned.scope === "project"
      ? projects.find((p) => p.id === pinned.projectId)
      : undefined;
  const scopedProjects =
    pinned.scope === "project"
      ? projects.filter((p) => p.id === pinned.projectId)
      : projects;
  const teams = [...delivery.teams.values()].filter(
    (t) =>
      !t.archivedAt &&
      (pinned.scope === "organization" || t.projectId === pinned.projectId),
  );
  const options = [
    ...(pinned.scope === "organization"
      ? [{ key: "organization", label: tr("Organization") }]
      : []),
    ...scopedProjects.map((p) => ({
      key: `project:${p.id}`,
      label: tr("Project · {name}", { name: p.name }),
    })),
    ...teams.map((t) => ({
      key: `team:${t.id}`,
      label: tr("Team · {name}", { name: t.name }),
    })),
  ];
  const [chosen, setChosen] = useState<string>();
  const linkedEntry = api.listing?.entries.find((e) => e.id === linked);
  const linkedKey = linkedEntry && targetKey(entryTarget(linkedEntry));
  const key =
    chosen ??
    (linkedKey && options.some((o) => o.key === linkedKey)
      ? linkedKey
      : (options[0]?.key ?? "organization"));
  const target = targetOf(key);
  const [showArchived, setShowArchived] = useState(false);
  const [adding, setAdding] = useState<"note" | "document" | null>(null);
  const entries = (api.listing?.entries ?? []).filter((e) =>
    inTarget(e, target),
  );
  const active = entries.filter((e) => !e.archivedAt);
  const archived = entries.filter((e) => e.archivedAt);
  const used = active.reduce((n, e) => n + e.current.content.length, 0);
  const targetProjectId =
    target.scope === "project"
      ? target.projectId
      : target.scope === "team"
        ? delivery.teams.get(target.teamId)?.projectId
        : undefined;
  const canManage =
    !!api.listing &&
    (api.listing.canManage ||
      (!!targetProjectId &&
        (api.listing.manageableProjectIds ?? []).includes(targetProjectId)));
  const nameOf = (id: string) => directoryName(directory, id);
  const inherited =
    pinned.scope === "project"
      ? (api.listing?.entries ?? []).filter(
          (e) => e.scope === "organization" && !e.archivedAt,
        ).length
      : 0;

  return (
    <SettingsSection
      id="intelligence-context"
      icon={<BookOpen />}
      title={tr("Lictory Intelligence Context")}
      description={
        pinnedProject
          ? tr("Added to every review of {project}'s work.", {
              project: pinnedProject.name,
            })
          : tr("Added to every review. The narrowest scope wins.")
      }
      action={
        canManage && !adding ? (
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setAdding("note")}
            >
              <NotebookPen className="size-3.5" /> {tr("Write note")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setAdding("document")}
            >
              <Upload className="size-3.5" /> {tr("Upload document")}
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-3">
        {options.length > 1 && (
          <>
            <label
              htmlFor="intelligence-context-scope"
              className="text-[13px] text-muted-foreground"
            >
              {tr("Scope")}
            </label>
            <DropdownSelect
              id="intelligence-context-scope"
              aria-label={tr("Context scope")}
              className="w-64"
              value={key}
              onValueChange={(v) => {
                setChosen(v);
                setAdding(null);
              }}
            >
              {options.map((o) => (
                <DropdownSelectOption key={o.key} value={o.key}>
                  {o.label}
                </DropdownSelectOption>
              ))}
            </DropdownSelect>
          </>
        )}
        {pinned.scope === "project" && (
          <span className="text-[13px] text-muted-foreground">
            {tr(
              {
                one: "Also applies: {count} organization entry.",
                other: "Also applies: {count} organization entries.",
              },
              { count: inherited },
            )}
          </span>
        )}
        <BudgetMeter used={used} />
      </div>
      {adding && (
        <ContextForm
          kind={adding}
          onCancel={() => setAdding(null)}
          onSubmit={async (fields) => {
            await api.send({
              action: "create",
              scope: target.scope,
              projectId:
                target.scope === "project" ? target.projectId : undefined,
              teamId: target.scope === "team" ? target.teamId : undefined,
              ...fields,
            });
            setAdding(null);
          }}
        />
      )}
      {api.loadError ? (
        <p role="alert" className="px-5 py-6 text-[13px] text-destructive">
          {api.loadError}
        </p>
      ) : !api.listing ? (
        <p className="flex items-center gap-2 px-5 py-6 text-[13px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
          {tr("Loading context…")}
        </p>
      ) : (
        <SettingsList
          isEmpty={active.length === 0 && (!showArchived || !archived.length)}
          empty={
            <>
              <StateIllustration kind="knowledge" className="size-28" />
              <span className="block text-sm font-medium text-foreground">
                {target.scope === "organization"
                  ? tr("No organization context yet")
                  : target.scope === "project"
                    ? tr("No project context yet")
                    : tr("No team context yet")}
              </span>
              {canManage && (
                <span className="mt-4 flex justify-center">
                  <Button size="sm" onClick={() => setAdding("note")}>
                    <NotebookPen className="size-3.5" />{" "}
                    {tr("Write the first note")}
                  </Button>
                </span>
              )}
            </>
          }
        >
          {[...active, ...(showArchived ? archived : [])].map((e) => (
            <EntryRow
              key={e.id}
              entry={e}
              canManage={canManage}
              defaultOpen={e.id === linked}
              nameOf={nameOf}
              send={api.send}
              history={api.history}
            />
          ))}
        </SettingsList>
      )}
      {archived.length > 0 && (
        <div className="border-t border-border px-5 py-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setShowArchived((v) => !v)}
          >
            {tr(
              showArchived
                ? "Hide archived ({count})"
                : "Show archived ({count})",
              { count: archived.length },
            )}
          </Button>
        </div>
      )}
    </SettingsSection>
  );
}

function BudgetMeter({ used }: { used: number }) {
  const over = used > CONTEXT_PROMPT_BUDGET;
  return (
    <span
      className={cn(
        "ml-auto text-xs tabular-nums",
        over ? "text-warning" : "text-muted-foreground",
      )}
      title={tr("Active context in this scope")}
    >
      {tr("{used} / {limit} characters", {
        used: chars(used),
        limit: chars(CONTEXT_PROMPT_BUDGET),
      })}
      {over && ` · ${tr("over budget, rest trimmed")}`}
    </span>
  );
}

type FormFields = { title: string; content?: string; file?: File };

function ContextForm({
  kind,
  initial,
  onCancel,
  onSubmit,
}: {
  kind: "note" | "document";
  initial?: { title: string; content: string };
  onCancel: () => void;
  onSubmit: (fields: FormFields) => Promise<void>;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [content, setContent] = useState(initial?.content ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const upload = kind === "document" && !initial;
  return (
    <form
      className="space-y-3 border-b border-border bg-muted/40 px-5 py-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        if (upload && !file)
          return setError(tr("Choose a document to upload."));
        if (file && file.size > MAX_CONTEXT_DOCUMENT_SIZE)
          return setError(
            tr("Documents can be at most {limit} MB.", {
              limit: MAX_CONTEXT_DOCUMENT_SIZE / 1024 / 1024,
            }),
          );
        setPending(true);
        try {
          await onSubmit(upload ? { title, file: file! } : { title, content });
        } catch (err) {
          setError(errorText(err, tr("Not saved.")));
        } finally {
          setPending(false);
        }
      }}
    >
      <p className="text-[13px] font-medium">
        {initial
          ? tr("Edit entry")
          : upload
            ? tr("Upload document")
            : tr("New note")}
      </p>
      <label className="block text-[13px]">
        <span className="text-muted-foreground">{tr("Title")}</span>
        <Input
          className="mt-1 h-8 rounded-md text-sm"
          value={title}
          maxLength={MAX_CONTEXT_TITLE}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={
            upload
              ? tr("e.g. API design guidelines")
              : tr("e.g. Payments glossary")
          }
          required
          autoFocus
        />
      </label>
      {upload ? (
        <label className="block text-[13px]">
          <span className="text-muted-foreground">{tr("Document")}</span>
          <input
            type="file"
            accept={ACCEPT_CONTEXT_DOCUMENTS}
            className="mt-1 block w-full text-[13px] file:mr-3 file:rounded-md file:border-0 file:bg-secondary file:px-2.5 file:py-1.5 file:text-[13px] file:font-medium"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f && !title.trim())
                setTitle(
                  f.name.replace(/\.[^.]+$/, "").slice(0, MAX_CONTEXT_TITLE),
                );
            }}
          />
          <span className="mt-1 block text-xs text-muted-foreground">
            {tr(
              "PDF, Word, PowerPoint, Excel, OpenDocument, RTF, EPUB, CSV, Markdown or text, up to {limit} MB. Scanned PDFs without text are not supported.",
              { limit: MAX_CONTEXT_DOCUMENT_SIZE / 1024 / 1024 },
            )}
          </span>
        </label>
      ) : (
        <div className="text-[13px]">
          <span className="text-muted-foreground">
            {tr("Content (Markdown)")}
          </span>
          <MarkdownEditor
            aria-label={tr("Context content")}
            containerClassName="mt-1"
            value={content}
            onValueChange={setContent}
            references={false}
            minHeight="14rem"
            maxHeight="32rem"
            placeholder={tr(
              "e.g. Every payment API is idempotent on the client's request ID.",
            )}
          />
          <span
            className={cn(
              "mt-1 block text-xs tabular-nums",
              content.length > MAX_CONTEXT_CONTENT
                ? "text-destructive"
                : "text-muted-foreground",
            )}
          >
            {tr("{used} / {limit} characters", {
              used: chars(content.length),
              limit: chars(MAX_CONTEXT_CONTENT),
            })}
          </span>
        </div>
      )}
      <InlineError>{error}</InlineError>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {tr("Cancel")}
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          {pending && (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
          )}
          {pending
            ? upload
              ? tr("Converting…")
              : tr("Saving…")
            : initial
              ? tr("Save new version")
              : upload
                ? tr("Upload")
                : tr("Add note")}
        </Button>
      </div>
    </form>
  );
}

function EntryRow({
  entry: e,
  canManage,
  defaultOpen,
  nameOf,
  send,
  history,
}: {
  entry: ContextEntrySummary;
  canManage: boolean;
  defaultOpen: boolean;
  nameOf: (id: string) => string;
  send: (fields: Record<string, string | File | undefined>) => Promise<void>;
  history: (entryId: string) => Promise<ContextVersionSummary[]>;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "history">("view");
  const [versions, setVersions] = useState<ContextVersionSummary[]>();
  const [viewing, setViewing] = useState<ContextVersionSummary>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const v = e.current;
  const Icon = e.kind === "document" ? FileText : NotebookPen;
  const act = async (fields: Record<string, string | File | undefined>) => {
    setError("");
    setPending(true);
    try {
      await send({ entryId: e.id, ...fields });
      setVersions(undefined);
    } catch (err) {
      setError(errorText(err, tr("Not saved.")));
    } finally {
      setPending(false);
    }
  };
  const replaceId = `context-replace-${e.id}`;
  const shown = viewing ?? v;
  return (
    <Collapsible
      defaultOpen={defaultOpen}
      className={cn(e.archivedAt && "opacity-70")}
    >
      <CollapsibleTrigger className="flex w-full items-center gap-3 px-5 py-2.5 text-left text-[13px] font-normal text-inherit hover:bg-muted/40">
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{v.title}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {[
              v.source?.filename ?? tr("Note"),
              `v${v.number}`,
              nameOf(v.authorId),
              relativeTime(v.createdAt),
              tr("{count} characters", { count: chars(v.content.length) }),
            ].join(" · ")}
          </span>
        </span>
        {e.archivedAt && <Badge>{tr("Archived")}</Badge>}
      </CollapsibleTrigger>
      <CollapsiblePanel className="space-y-3 px-5 pb-4">
        {mode === "edit" ? (
          <ContextForm
            kind="note"
            initial={{ title: v.title, content: v.content }}
            onCancel={() => setMode("view")}
            onSubmit={async (fields) => {
              await send({ action: "revise", entryId: e.id, ...fields });
              setVersions(undefined);
              setMode("view");
            }}
          />
        ) : (
          <>
            {mode === "history" && !versions && (
              <p className="rounded-md border px-3.5 py-2.5 text-xs text-muted-foreground">
                {tr("Loading history…")}
              </p>
            )}
            {mode === "history" && versions && (
              <ToggleGroup
                aria-label={tr("Versions")}
                orientation="vertical"
                deselectable={false}
                value={[shown.id]}
                onValueChange={([id]) =>
                  setViewing(
                    id === v.id ? undefined : versions.find((x) => x.id === id),
                  )
                }
                className="flex flex-col gap-0.5 rounded-md border p-1.5"
              >
                {versions.map((x) => (
                  <Toggle
                    key={x.id}
                    value={x.id}
                    className="m-0 flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-muted data-pressed:bg-muted"
                  >
                    <span className="w-8 font-medium tabular-nums">
                      v{x.number}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {x.title}
                      {x.source && ` · ${x.source.filename}`}
                    </span>
                    <span className="shrink-0 text-muted-foreground">
                      {nameOf(x.authorId)} · {relativeTime(x.createdAt)}
                    </span>
                  </Toggle>
                ))}
              </ToggleGroup>
            )}
            {viewing && (
              <p className="text-xs text-warning">
                {tr(
                  "Viewing version {viewed}. Lictory Intelligence uses version {current}.",
                  { viewed: viewing.number, current: v.number },
                )}
              </p>
            )}
            <div className="max-h-80 overflow-y-auto rounded-md border bg-background px-4 py-3">
              <Markdown
                source={shown.content}
                className="text-[13px] leading-6"
              />
            </div>
          </>
        )}
        <InlineError>{error}</InlineError>
        {mode !== "edit" && (
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                if (mode === "history") {
                  setMode("view");
                  setViewing(undefined);
                  return;
                }
                setMode("history");
                if (!versions)
                  history(e.id)
                    .then(setVersions)
                    .catch((err: unknown) =>
                      setError(errorText(err, tr("Not loaded."))),
                    );
              }}
            >
              <History className="size-3.5" />
              {mode === "history"
                ? tr("Hide history")
                : tr("History ({count})", { count: e.versions })}
            </Button>
            {canManage && !e.archivedAt && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => {
                    setViewing(undefined);
                    setMode("edit");
                  }}
                >
                  <NotebookPen className="size-3.5" /> {tr("Edit")}
                </Button>
                {e.kind === "document" && (
                  <>
                    <input
                      id={replaceId}
                      type="file"
                      accept={ACCEPT_CONTEXT_DOCUMENTS}
                      className="sr-only"
                      aria-label={tr("Replace {title} with a new file", {
                        title: v.title,
                      })}
                      onChange={(ev) => {
                        const file = ev.target.files?.[0];
                        ev.target.value = "";
                        if (file)
                          void act({
                            action: "revise",
                            title: v.title,
                            file,
                          });
                      }}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      onClick={() =>
                        document.getElementById(replaceId)?.click()
                      }
                    >
                      <Upload className="size-3.5" />
                      {pending ? tr("Converting…") : tr("Replace file")}
                    </Button>
                  </>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => void act({ action: "archive" })}
                >
                  <Archive className="size-3.5" /> {tr("Archive")}
                </Button>
              </>
            )}
            {canManage && e.archivedAt && (
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => void act({ action: "restore" })}
              >
                <RotateCcw className="size-3.5" /> {tr("Restore")}
              </Button>
            )}
          </div>
        )}
      </CollapsiblePanel>
    </Collapsible>
  );
}
