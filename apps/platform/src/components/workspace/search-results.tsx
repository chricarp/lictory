import { PageHeader } from "@lictory/platform/components/shell/page-header";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BadgeCheck,
  BookOpen,
  FileText,
  Loader,
  ScrollText,
  Search,
} from "lucide-react";
import { Input } from "@ui-sdk/react/input";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { callCapability } from "@lictory/core/capabilities/client";
import type {
  KnowledgeKind,
  KnowledgeResult,
} from "@lictory/core/capabilities/product-knowledge";
import { paths } from "@lictory/core/lib/paths";
import { Button } from "@lictory/ui/button";
import { EmptyState } from "@lictory/ui/primitives";
import {
  Link,
  useRouter,
  useSearchParams,
} from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  Highlighted,
  MIN_CONTENT_QUERY,
  StaleNotice,
} from "@lictory/platform/components/workspace/content-search";
import {
  useSearchFreshness,
  useVisibleRefresh,
} from "@lictory/platform/components/workspace/search-freshness";
import {
  nextRequest as after,
  refreshBatches,
  type SearchAnswer as Answer,
  type SearchRequest as Request,
} from "@lictory/platform/components/workspace/search-batches";
import { tr, trc, msg, errorText, type Message } from "@lictory/core/i18n/text";

// "See all results" (docs/internals/spaces.md#search-and-product-knowledge):
// everything searchKnowledge finds for a query, beyond the palette's first
// few, filtered by kind and project, a bounded batch at a time (each batch
// continues after the previous one's position, so results added meanwhile
// never repeat). The query and filters live in the address
// (`/{org}/search?q=&kind=&project=`), so a result list can be shared and
// reopened; what was loaded belongs to one person, organization and query
// and is dropped when any of them changes. Every loaded batch is read again,
// from the beginning (search-batches.ts), when synchronized access,
// publication or item state changes and at a bounded interval while visible
// (search-freshness.ts); when that fails the results stay, marked as not
// checked since they were last read, with Retry.

const filters = [
  { id: "all", label: msg("All"), kinds: undefined },
  { id: "pages", label: msg("Pages"), kinds: ["page"] },
  {
    id: "specifications",
    label: msg("Specifications"),
    kinds: ["item", "approved", "delivered"],
  },
  { id: "decisions", label: msg("Decisions"), kinds: ["decision"] },
] as const satisfies readonly {
  id: string;
  label: Message;
  kinds: readonly KnowledgeKind[] | undefined;
}[];
type FilterId = (typeof filters)[number]["id"];
const ALL_KINDS: KnowledgeKind[] = [
  "page",
  "item",
  "decision",
  "approved",
  "delivered",
];
// Per kind and batch (the capability's bound).
const BATCH = 20;

type Loaded = {
  key: string;
  // The batches asked for, in order, and the answers that arrived (as many
  // as there are requests once nothing is loading).
  requests: Request[];
  answers: Answer[];
  error?: string;
  // What the synchronized rows said about the results when they were read.
  facts: string;
  // When the answers were last read, and whether reading them again failed
  // since: they stay on screen, said to be unchecked, until a read succeeds.
  checkedAt?: number;
  stale?: true;
};

const fetchBatch = (
  organizationId: string,
  query: string,
  projectId: string | undefined,
  request: Request,
) =>
  callCapability<Answer>("searchKnowledge", {
    organizationId,
    query,
    kinds: request.kinds,
    limit: BATCH,
    ...(request.cursor ? { cursor: request.cursor } : {}),
    ...(projectId ? { projectId } : {}),
  });

// Every batch in order, each result once. An agreement names that exact
// revision more precisely than the item it belongs to, whichever batch it
// arrived in.
function merge(answers: readonly Answer[]) {
  const all = answers.flatMap((a) => a.results);
  const agreed = new Set(
    all
      .filter((r) => r.kind === "approved" || r.kind === "delivered")
      .map((r) => r.id),
  );
  const seen = new Set<string>();
  return all.filter((r) => {
    const id = `${r.kind}:${r.id}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return !(r.kind === "item" && r.revisionId && agreed.has(r.revisionId));
  });
}

const kindLabel: Record<KnowledgeKind, () => string> = {
  page: () => tr("Page"),
  item: () => tr("Specification"),
  approved: () => trc("feminine", "Approved"),
  delivered: () => trc("feminine", "Delivered"),
  decision: () => tr("Decision"),
};

function useSearchResults(
  userId: string,
  organizationId: string,
  query: string,
  kinds: readonly KnowledgeKind[],
  projectId: string | undefined,
) {
  const key = JSON.stringify([userId, organizationId, query, kinds, projectId]);
  const active = query.length >= MIN_CONTENT_QUERY;
  const fresh = useSearchFreshness();
  const factsOf = useRef(fresh.facts);
  useEffect(() => {
    factsOf.current = fresh.facts;
  });
  const [loaded, setLoaded] = useState<Loaded>(() => ({
    key,
    requests: [{ cursor: null, kinds }],
    answers: [],
    facts: "",
  }));
  // A new person, organization, query or filter starts again from nothing.
  const mine = useMemo<Loaded>(
    () =>
      loaded.key === key
        ? loaded
        : { key, requests: [{ cursor: null, kinds }], answers: [], facts: "" },
    [loaded, key, kinds],
  );
  if (mine !== loaded) setLoaded(mine);
  const waiting = mine.answers.length < mine.requests.length;
  const nextRequest =
    waiting && !mine.error ? mine.requests[mine.answers.length] : null;

  // The batch asked for and not answered yet.
  useEffect(() => {
    if (!active || !nextRequest) return;
    let current = true;
    fetchBatch(organizationId, query, projectId, nextRequest).then(
      (answer) => {
        if (!current) return;
        setLoaded((prev) => {
          if (
            prev.key !== key ||
            prev.requests[prev.answers.length] !== nextRequest
          )
            return prev;
          const answers = [...prev.answers, answer];
          return {
            ...prev,
            answers,
            error: undefined,
            facts: factsOf.current(merge(answers)),
            checkedAt: Date.now(),
            stale: undefined,
          };
        });
      },
      (error: unknown) => {
        if (!current) return;
        setLoaded((prev) =>
          prev.key !== key
            ? prev
            : {
                ...prev,
                error: errorText(error, tr("The search failed. Try again.")),
              },
        );
      },
    );
    return () => {
      current = false;
    };
  }, [active, key, nextRequest, organizationId, query, projectId]);

  // Every loaded batch again, in order from the beginning, each continuing
  // after the newly read one (search-batches.ts). What it no longer finds
  // leaves; a failure keeps what is shown, marked as not checked (the next
  // refresh, or Retry, reads again).
  const refreshing = useRef<Request[] | null>(null);
  const refresh = useCallback(() => {
    if (!active || waiting || mine.error) return;
    const requests = mine.requests;
    if (refreshing.current === requests) return;
    refreshing.current = requests;
    void refreshBatches(requests[0]!, requests.length, (r) =>
      fetchBatch(organizationId, query, projectId, r),
    )
      .then(
        (read) =>
          setLoaded((prev) =>
            prev.key !== key || prev.requests !== requests
              ? prev
              : {
                  ...prev,
                  ...read,
                  facts: factsOf.current(merge(read.answers)),
                  checkedAt: Date.now(),
                  stale: undefined,
                },
          ),
        () =>
          setLoaded((prev) =>
            prev.key !== key || prev.requests !== requests
              ? prev
              : {
                  ...prev,
                  stale: true,
                  // Not again at once for the same change: the interval,
                  // focus or Retry reads again.
                  facts: factsOf.current(merge(prev.answers)),
                },
          ),
      )
      .finally(() => {
        if (refreshing.current === requests) refreshing.current = null;
      });
  }, [active, waiting, mine, key, organizationId, query, projectId]);

  const merged = useMemo(() => merge(mine.answers), [mine.answers]);
  // Synchronized rows changed what they say about these results: read them
  // again (shortly, so a burst of changes is one read).
  const facts = fresh.facts(merged);
  const changed = !waiting && mine.answers.length > 0 && facts !== mine.facts;
  useEffect(() => {
    if (!changed) return;
    const timer = setTimeout(refresh, 300);
    return () => clearTimeout(timer);
  }, [changed, facts, refresh]);
  useVisibleRefresh(refresh, active && !waiting);
  const visibleResults = useMemo(
    () => (active ? fresh.visible(merged) : []),
    [active, fresh, merged],
  );

  const last = mine.answers.at(-1);
  const status = !active
    ? "idle"
    : mine.error
      ? "error"
      : waiting
        ? "loading"
        : "done";
  return {
    results: visibleResults,
    status,
    error: mine.error,
    more: status === "done" && Boolean(last && after(last)),
    // Shown results that could not be checked again, and since when.
    stale:
      status === "done" && mine.stale && mine.checkedAt
        ? { checkedAt: mine.checkedAt, retry: refresh }
        : null,
    loadMore: () => {
      const next = last && after(last);
      if (!next) return;
      setLoaded({ ...mine, requests: [...mine.requests, next] });
    },
    retry: () => setLoaded({ ...mine, error: undefined }),
  } as const;
}

export function SearchResults() {
  const { organization, userId, projects } = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const query = (params.get("q") ?? "").trim();
  const filter: FilterId =
    filters.find((f) => f.id === params.get("kind"))?.id ?? "all";
  const visibleProjects = projects.filter((p) => !p.archivedAt);
  const projectId = visibleProjects.some((p) => p.id === params.get("project"))
    ? (params.get("project") ?? undefined)
    : undefined;
  const kinds = useMemo(
    () => [...(filters.find((f) => f.id === filter)?.kinds ?? ALL_KINDS)],
    [filter],
  );
  const search = useSearchResults(
    userId,
    organization.id,
    query,
    kinds,
    projectId,
  );
  const [draft, setDraft] = useState(query);
  const [lastQuery, setLastQuery] = useState(query);
  if (lastQuery !== query) {
    setLastQuery(query);
    setDraft(query);
  }
  const navigate = (next: {
    q?: string;
    kind?: FilterId;
    project?: string;
  }) => {
    const q = next.q ?? query;
    const kind = next.kind ?? filter;
    const project = next.project ?? projectId ?? "";
    router.replace(
      paths.search(organization.slug, {
        q,
        ...(kind !== "all" ? { kind } : {}),
        ...(project ? { project } : {}),
      }),
    );
  };
  const projectField = useId();
  return (
    <div className="flex h-full flex-col">
      <PageHeader title={tr("Search")} icon={<Search />} ownSearch />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-5">
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              navigate({ q: draft.trim() });
            }}
            className="flex items-center gap-2 rounded-lg border border-input bg-card px-3 focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/10"
          >
            <Search
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-label={tr("Search pages, specifications and decisions")}
              placeholder={tr("Search pages, specifications and decisions")}
              className="h-10 w-full bg-transparent text-sm outline-none placeholder:text-placeholder touch:text-base"
            />
          </form>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <RadioGroup
              aria-label={tr("Kind")}
              value={filter}
              onValueChange={(kind) => {
                if (kind !== null && kind !== filter) navigate({ kind });
              }}
              className="flex flex-row flex-wrap items-center gap-1"
            >
              {filters.map((f) => (
                <Radio
                  key={f.id}
                  value={f.id}
                  className="inline-flex h-7 items-center rounded-full px-3 text-[13px] text-muted-foreground ring-1 ring-foreground/10 focus-ring outline-none hover:text-foreground data-checked:bg-foreground data-checked:text-background data-checked:ring-0 data-checked:hover:text-background"
                >
                  {tr(f.label)}
                </Radio>
              ))}
            </RadioGroup>
            {visibleProjects.length > 1 && (
              <label
                htmlFor={projectField}
                className="ml-auto flex items-center gap-2 text-xs text-muted-foreground"
              >
                {tr("Project")}
                <DropdownSelect
                  id={projectField}
                  value={projectId ?? ""}
                  onValueChange={(value) => navigate({ project: value })}
                  className="w-full"
                >
                  <DropdownSelectOption value="">
                    {tr("All projects")}
                  </DropdownSelectOption>
                  {visibleProjects.map((p) => (
                    <DropdownSelectOption key={p.id} value={p.id}>
                      {p.name}
                    </DropdownSelectOption>
                  ))}
                </DropdownSelect>
              </label>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {tr(
              "Finds every word you type, in any order. Title matches first.",
            )}
          </p>
          {search.status === "idle" ? (
            <EmptyState
              illustration="search"
              title={tr("Search everything you can read")}
            >
              {tr("Type at least {count} characters.", {
                count: MIN_CONTENT_QUERY,
              })}
            </EmptyState>
          ) : search.results.length === 0 && search.status === "done" ? (
            <EmptyState
              illustration="search"
              title={tr("No matches for “{query}”", { query })}
            >
              {filter !== "all" || projectId
                ? tr("Try all kinds and projects, or fewer words.")
                : tr("Try fewer or different words.")}
            </EmptyState>
          ) : (
            <ul
              aria-label={tr("Results for “{query}”", { query })}
              className="overflow-hidden rounded-lg border"
            >
              {search.results.map((r) => (
                <ResultRow key={`${r.kind}:${r.id}`} result={r} />
              ))}
            </ul>
          )}
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground"
          >
            {search.status === "loading" ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader
                  className="size-3.5 motion-safe:animate-spin"
                  aria-hidden
                />
                {tr("Searching…")}
              </span>
            ) : search.status === "error" ? (
              <>
                <span className="text-destructive">
                  {tr("Could not search: {error}", {
                    error: search.error ?? "",
                  })}
                </span>
                <Button size="sm" variant="secondary" onClick={search.retry}>
                  {tr("Try again")}
                </Button>
              </>
            ) : search.status === "done" && search.results.length > 0 ? (
              <span>
                {search.more
                  ? tr(
                      {
                        one: "{count} result so far",
                        other: "{count} results so far",
                      },
                      { count: search.results.length },
                    )
                  : tr(
                      { one: "{count} result", other: "{count} results" },
                      { count: search.results.length },
                    )}
              </span>
            ) : null}
            {search.stale && (
              <StaleNotice
                checkedAt={search.stale.checkedAt}
                onRetry={search.stale.retry}
              />
            )}
            {search.more && (
              <Button size="sm" variant="secondary" onClick={search.loadMore}>
                {tr("Show more results")}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function ResultRow({ result: r }: { result: KnowledgeResult }) {
  const where =
    r.kind === "page" ? [r.space.name, ...r.path].join(" / ") : r.key;
  const version =
    r.kind === "page"
      ? `v${r.version}`
      : r.kind === "item"
        ? r.revisionNumber
          ? tr("revision {number}", { number: r.revisionNumber })
          : null
        : tr("revision {number}", { number: r.revisionNumber });
  // The seal is for agreements only (approved or delivered revisions); a
  // specification as it is now carries no approval.
  const icon =
    r.kind === "page" ? (
      <FileText className="size-4" aria-hidden />
    ) : r.kind === "decision" ? (
      <BookOpen className="size-4" aria-hidden />
    ) : r.kind === "item" ? (
      <ScrollText className="size-4" aria-hidden />
    ) : (
      <BadgeCheck className="size-4" aria-hidden />
    );
  return (
    <li className="relative flex items-start gap-3 border-b px-3 py-2.5 text-[13px] last:border-b-0 hover:bg-muted/50">
      <span className="mt-0.5 grid size-4 shrink-0 place-items-center text-muted-foreground">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        {/* A long title wraps (two lines at most, so names that differ only
            at the end stay apart on phones) and the kind and version move
            to their own line when they no longer fit beside it. */}
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <Link
            href={r.href}
            // The padding gives the link a 24px target without moving the
            // text (WCAG 2.5.8).
            className="-my-[3px] line-clamp-2 min-w-0 py-[3px] font-medium break-words outline-none after:absolute after:inset-0 focus-visible:underline"
          >
            <Highlighted text={r.title} highlights={r.titleHighlights} />
          </Link>
          <span className="shrink-0 text-xs text-muted-foreground">
            {kindLabel[r.kind]()}
            {version ? ` · ${version}` : ""}
          </span>
        </div>
        <p className="flex min-w-0 items-baseline gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">{where}</span>
          {r.kind !== "page" && r.kind !== "item" && (
            // The title opens the revision this result is about; this opens
            // the item as it is now.
            <Link
              href={r.currentHref}
              aria-label={tr("Open current {key}", { key: r.key })}
              className="relative z-10 -my-1 inline-flex min-h-6 shrink-0 items-center rounded-sm underline decoration-foreground/30 underline-offset-2 focus-ring outline-none hover:text-foreground hover:decoration-foreground"
            >
              {tr("Open current")}
            </Link>
          )}
        </p>
        {r.snippet.text && (
          <p className="mt-1 line-clamp-2 text-xs leading-[1.45] text-foreground/80">
            <Highlighted
              text={r.snippet.text}
              highlights={r.snippet.highlights}
            />
          </p>
        )}
      </div>
    </li>
  );
}
