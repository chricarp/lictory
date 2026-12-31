import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import {
  createContext,
  lazy,
  Suspense,
  useContext,
  useEffect,
  useCallback,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  FilePlus2,
  Plus,
  Search,
} from "lucide-react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { Input } from "@ui-sdk/react/input";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import { SectionLabel } from "@lictory/ui/primitives";
import { MarkdownEditor } from "@lictory/platform/components/editor/markdown-editor";
import { Markdown } from "@lictory/platform/components/items/markdown";
import { useItem } from "@lictory/platform/components/items/item-context";
import { callCapability } from "@lictory/core/capabilities/client";
import {
  canArchiveDecision,
  canRecordDecisions,
  type EntityOf,
} from "@lictory/core/contracts/protocol";
import { Link } from "@lictory/platform/lib/navigation";
import { errorText, tr, trc } from "@lictory/core/i18n/text";

// Proposes adding a decision to a page (Lictory Spaces), loaded on demand.
const AddDecisionToPage = lazy(() =>
  import("@lictory/platform/components/spaces/work/add-decision").then((m) => ({
    default: m.AddDecisionToPage,
  })),
);

type KnowledgeResult = {
  id: string;
  title: string;
  excerpt: string;
  kind: "decision" | "approved" | "delivered";
  key: string;
  revisionNumber: number;
  href: string;
};

// A resolved discussion often holds the conclusion worth keeping. Threads ask
// the item's Decisions section to start a decision from them; the section
// registers how to open its composer while it is mounted.
// `resolve`: the discussion is still open and is resolved when, and only
// when, the decision is saved.
type RecordFrom = (
  threadId: string,
  body: string,
  options?: { resolve?: boolean },
) => void;
type ComposerScope = {
  register: (open: RecordFrom) => () => void;
  open: RecordFrom;
};
const ComposerScopeContext = createContext<ComposerScope | null>(null);

export function DecisionComposerScope({ children }: { children: ReactNode }) {
  const openerRef = useRef<RecordFrom | null>(null);
  const [scope] = useState<ComposerScope>(() => ({
    register: (open) => {
      openerRef.current = open;
      return () => {
        if (openerRef.current === open) openerRef.current = null;
      };
    },
    open: (threadId, body, options) =>
      openerRef.current?.(threadId, body, options),
  }));
  return (
    <ComposerScopeContext.Provider value={scope}>
      {children}
    </ComposerScopeContext.Provider>
  );
}

// Opens the item's decision composer with a discussion as its source, or
// undefined where no Decisions section can record one.
export function useRecordDecisionFrom() {
  const scope = useContext(ComposerScopeContext);
  const { readOnly, capabilities } = useItem();
  if (!scope || readOnly || !canRecordDecisions(capabilities)) return;
  return scope.open;
}

export function Decisions() {
  const {
    entities,
    messages,
    item,
    current,
    readOnly,
    capabilities,
    userId,
    memberName,
    revisionNumber,
    base,
    mutateConfirmed,
  } = useItem();
  const decisions = entities.filter(
    (e): e is EntityOf<"decision"> => e.type === "decision",
  );
  const [showArchived, setShowArchived] = useState(false);
  const [addingToPage, setAddingToPage] = useState<EntityOf<"decision">>();
  const [composing, setComposing] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [sourceThreadId, setSourceThreadId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const canRecord = !readOnly && canRecordDecisions(capabilities);
  const titleRef = useRef<HTMLInputElement>(null);
  const scope = useContext(ComposerScopeContext);
  // The conclusion last copied in from a discussion: replaced when another
  // discussion becomes the source, unlike details the person wrote.
  const prefilledRef = useRef("");
  const [resolveSource, setResolveSource] = useState(false);
  // Swaps in another discussion's conclusion unless the person wrote their
  // own details. The previous prefill is captured now: the updater runs later.
  const prefill = useCallback((conclusion: string) => {
    const previous = prefilledRef.current;
    setBody((current) =>
      !current.trim() || current === previous ? conclusion : current,
    );
    prefilledRef.current = conclusion;
  }, []);
  useEffect(() => {
    if (!scope || !canRecord) return;
    return scope.register((threadId, conclusion, options) => {
      setSourceThreadId(threadId);
      prefill(conclusion);
      setResolveSource(Boolean(options?.resolve));
      setComposing(true);
      // The form renders on the next frame; then bring it into view.
      requestAnimationFrame(() => {
        titleRef.current?.scrollIntoView({ block: "center" });
        titleRef.current?.focus({ preventScroll: true });
      });
    });
  }, [scope, canRecord, prefill]);
  // Resolved specification discussions, and the one a thread just asked to
  // record (its resolution may not have synchronized yet).
  const sources = entities.filter(
    (e): e is EntityOf<"thread"> =>
      e.type === "thread" &&
      (e.status === "resolved" || e.id === sourceThreadId) &&
      !e.pullRequestId &&
      !e.suggestionId,
  );
  const sourceLabel = (thread: EntityOf<"thread">) => {
    const opening = messages
      .find((m) => m.threadId === thread.id)
      ?.body.replace(/\s+/g, " ")
      .trim();
    const text =
      thread.anchor?.quote ?? opening ?? thread.anchor?.section ?? "";
    return text.length > 80
      ? `${text.slice(0, 79)}…`
      : text || tr("Resolved discussion");
  };
  // `explain` says what already succeeded when a later step fails.
  const run = async (
    command: Parameters<typeof mutateConfirmed>[0],
    explain = (reason: string) => reason,
  ) => {
    setPending(true);
    setError(undefined);
    try {
      await mutateConfirmed(command);
      return true;
    } catch (e) {
      setError(explain(errorText(e, tr("The decision was not saved."))));
      return false;
    } finally {
      setPending(false);
    }
  };
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <BookOpen className="size-3.5 text-muted-foreground" />
        <SectionLabel>{tr("Decisions")}</SectionLabel>
        {canRecord && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={() => setComposing(true)}
          >
            <Plus className="size-3.5" /> {tr("Record decision")}
          </Button>
        )}
      </div>
      {decisions
        .filter((d) => showArchived || !d.archivedAt)
        .map((d) => (
          <article
            key={d.id}
            className="space-y-2 rounded-lg border bg-card p-3"
          >
            <div className="flex items-start gap-2">
              <h3 className="flex-1 text-sm font-medium">
                {d.title}
                {d.archivedAt && (
                  <span className="ml-2 text-xs text-muted-foreground">
                    {trc("feminine", "Archived")}
                  </span>
                )}
              </h3>
              {!d.archivedAt && (
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={tr("Add to a page: {title}", { title: d.title })}
                  title={tr("Add to a page")}
                  onClick={() => setAddingToPage(d)}
                >
                  <FilePlus2 className="size-3.5" />
                </Button>
              )}
              {!readOnly && canArchiveDecision(capabilities, d, userId) && (
                <Button
                  size="icon"
                  variant="ghost"
                  disabled={pending}
                  aria-label={tr(
                    d.archivedAt
                      ? "Restore decision: {title}"
                      : "Archive decision: {title}",
                    { title: d.title },
                  )}
                  onClick={() =>
                    void run({
                      type: "setDecisionArchived",
                      workItemId: item.id,
                      decisionId: d.id,
                      archived: !d.archivedAt,
                    })
                  }
                >
                  {d.archivedAt ? (
                    <ArchiveRestore className="size-3.5" />
                  ) : (
                    <Archive className="size-3.5" />
                  )}
                </Button>
              )}
            </div>
            <Markdown source={d.body} />
            <p className="text-xs text-muted-foreground">
              {/* The revision the decision was reached on, which may
                  predate the text it now governs. */}
              {memberName(d.authorId)} ·{" "}
              <Origin
                number={revisionNumber(d.revisionId)}
                discussed={Boolean(d.sourceThreadId)}
              />
            </p>
          </article>
        ))}
      {addingToPage && (
        <Suspense fallback={null}>
          <AddDecisionToPage
            decision={addingToPage}
            workItemId={item.id}
            revisionId={addingToPage.revisionId ?? item.revisionId}
            onClose={() => setAddingToPage(undefined)}
          />
        </Suspense>
      )}
      {decisions.some((d) => d.archivedAt) && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Checkbox
            checked={showArchived}
            onCheckedChange={(checked) => setShowArchived(checked === true)}
          />
          {tr("Show archived decisions")}
        </label>
      )}
      {composing && (
        <form
          className="space-y-3 rounded-lg border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void (async () => {
              // Resolving and recording happen together on save; cancelling
              // leaves the discussion open.
              const source = entities.find(
                (e): e is EntityOf<"thread"> =>
                  e.type === "thread" && e.id === sourceThreadId,
              );
              const resolving = resolveSource && source?.status === "open";
              if (
                resolving &&
                !(await run({
                  type: "setThreadState",
                  workItemId: item.id,
                  threadId: source.id,
                  resolved: true,
                  blocking: source.blocking,
                }))
              )
                return;
              if (resolving) setResolveSource(false);
              if (
                await run(
                  {
                    type: "recordDecision",
                    ...base,
                    decisionId: crypto.randomUUID(),
                    title: title.trim(),
                    body: body.trim(),
                    ...(sourceThreadId ? { sourceThreadId } : {}),
                  },
                  resolving
                    ? (reason) =>
                        tr(
                          "The discussion was resolved, but the decision was not recorded: {reason} Save again to record it.",
                          { reason },
                        )
                    : undefined,
                )
              ) {
                setTitle("");
                setBody("");
                setSourceThreadId("");
                setResolveSource(false);
                prefilledRef.current = "";
                setComposing(false);
              }
            })();
          }}
        >
          <label className="block space-y-1 text-xs font-medium">
            {tr("Conclusion")}
            <Input
              ref={titleRef}
              aria-label={tr("Decision title")}
              value={title}
              onValueChange={(value) => setTitle(value)}
              maxLength={240}
              required
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              placeholder={tr("e.g. Retries reuse the original transaction ID")}
            />
          </label>
          <MarkdownEditor
            aria-label={tr("Decision details")}
            value={body}
            onValueChange={setBody}
            placeholder={tr("What was agreed, why, and any limits…")}
            compact
            minHeight="5rem"
            maxHeight="20rem"
          />
          {sources.length > 0 && (
            <label className="block space-y-1 text-xs font-medium">
              {tr("Source discussion")}
              <DropdownSelect
                aria-label={tr("Decision source discussion")}
                value={sourceThreadId}
                onValueChange={(value) => {
                  const threadId = value;
                  setSourceThreadId(threadId);
                  setResolveSource(false);
                  prefill(
                    messages.filter((m) => m.threadId === threadId).at(-1)
                      ?.body ?? "",
                  );
                }}
                className="w-full"
              >
                <DropdownSelectOption value="">
                  {tr("Current revision {number}", {
                    number: current?.number ?? "",
                  })}
                </DropdownSelectOption>
                {sources.map((t) => (
                  <DropdownSelectOption key={t.id} value={t.id}>
                    {sourceLabel(t)}
                  </DropdownSelectOption>
                ))}
              </DropdownSelect>
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => {
                setResolveSource(false);
                setComposing(false);
              }}
            >
              {tr("Cancel")}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={pending || !title.trim() || !body.trim()}
            >
              {resolveSource
                ? tr("Resolve and save decision")
                : tr("Save decision")}
            </Button>
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <RelatedKnowledge />
    </section>
  );
}

// The revision a decision was reached on, when it is still known.
function Origin({
  number,
  discussed,
}: {
  number: number | undefined;
  discussed: boolean;
}) {
  if (number === undefined)
    return discussed
      ? tr("from a discussion on an earlier revision")
      : tr("recorded on an earlier revision");
  return discussed
    ? tr("from a discussion on revision {number}", { number })
    : tr("recorded on revision {number}", { number });
}

function RelatedKnowledge() {
  const { item } = useItem();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<KnowledgeResult[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  return (
    <Collapsible className="space-y-2">
      <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
        <Search className="size-3.5" /> {tr("Find related agreements")}
      </CollapsibleTrigger>
      <CollapsiblePanel className="space-y-2">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setLoading(true);
            setError(undefined);
            void callCapability<{ results: KnowledgeResult[] }>(
              "searchProductKnowledge",
              {
                organizationId: item.organizationId,
                projectId: item.projectId,
                query,
                limit: 5,
                kinds: ["decision", "approved", "delivered"],
              },
            )
              .then((r) => setResults(r.results))
              .catch((e: unknown) =>
                setError(errorText(e, tr("Could not find agreements."))),
              )
              .finally(() => setLoading(false));
          }}
        >
          <Input
            aria-label={tr("Search product agreements")}
            value={query}
            onValueChange={(value) => setQuery(value)}
            maxLength={200}
            placeholder={tr("Search decisions and specifications…")}
            className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm"
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={loading}
          >
            {tr("Search")}
          </Button>
        </form>
        {results?.length === 0 && (
          <p className="text-xs text-muted-foreground">{tr("No matches.")}</p>
        )}
        {results?.map((r) => (
          <div key={`${r.kind}:${r.id}`} className="rounded-md border p-3">
            <Link href={r.href} className="text-sm font-medium hover:underline">
              {r.title}
            </Link>
            <p className="text-xs text-muted-foreground">
              {r.key} · {tr("revision {number}", { number: r.revisionNumber })}{" "}
              ·{" "}
              {r.kind === "decision"
                ? tr("Recorded conclusion")
                : r.kind === "delivered"
                  ? tr("Recorded delivered scope")
                  : tr("Approved intent")}
            </p>
            <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">
              {r.excerpt}
            </p>
          </div>
        ))}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </CollapsiblePanel>
    </Collapsible>
  );
}
