import { Link } from "@lictory/platform/lib/navigation";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import { BookOpen, FileText } from "lucide-react";
import { paths } from "@lictory/core/lib/paths";
import type { PageEvidence } from "@lictory/platform/components/intelligence/chat/activity";
import {
  scopeLabel,
  type IntelligenceContextUse,
} from "@lictory/core/intelligence/shared";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { tr, trc } from "@lictory/core/i18n/text";

// Where a citation points: the settings page that manages its scope.
function useContextHref() {
  const { organization } = useWorkspace();
  return (use: IntelligenceContextUse) =>
    `${paths.settings(organization.slug)}?context=${encodeURIComponent(use.entryId)}#intelligence-context`;
}

const versionTitle = (use: IntelligenceContextUse) => {
  const { version } = use;
  if (use.scope === "organization")
    return tr("Organization context · version {version}", { version });
  if (use.scope === "team")
    return tr("Team context · version {version}", { version });
  return tr("Project context · version {version}", { version });
};
const label = (use: IntelligenceContextUse) =>
  use.scope === "organization" ? use.title : `${use.scopeName} › ${use.title}`;

// The entries a finding relied on. Citations let people check Lictory
// Intelligence against the knowledge it used instead of taking its word for it.
export function ContextCitations({
  context,
}: {
  context: IntelligenceContextUse[];
}) {
  const href = useContextHref();
  if (!context.length) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
      <BookOpen aria-hidden className="size-3.5 shrink-0" />
      <span>{tr("Based on")}</span>
      {context.map((c, i) => (
        <span key={c.entryId}>
          <Link
            href={href(c)}
            className="font-medium text-foreground/80 hover:underline"
            title={versionTitle(c)}
          >
            {label(c)}
          </Link>
          {i < context.length - 1 && ","}
        </span>
      ))}
    </p>
  );
}

function openTitle({ title, version, published }: PageEvidence) {
  if (version !== null)
    return tr("Open version {version} of {title}", { version, title });
  if (published === false)
    return tr("Open an earlier version of {title}", { title });
  return published
    ? tr("Open published version of {title}", { title })
    : undefined;
}

// Pages of Lictory Spaces the assistant read or found, each at the exact
// version it used: the link opens that version (`?commit=`), so people
// check the answer against what was actually read, not today's page.
export function PageCitations({ pages }: { pages: readonly PageEvidence[] }) {
  if (!pages.length) return null;
  return (
    <ul aria-label={tr("Pages used")} className="-mx-1 grid">
      {pages.map((p) => {
        const version =
          p.version !== null
            ? tr("version {version}", { version: p.version })
            : p.published === false
              ? tr("an earlier version")
              : p.published
                ? tr("published version")
                : null;
        const detail = [
          p.space,
          version,
          p.publishing === "reviewed"
            ? trc("feminine", "reviewed")
            : p.publishing === "direct"
              ? tr("published directly")
              : null,
        ]
          .filter(Boolean)
          .join(" · ");
        const content = (
          <>
            <FileText
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="min-w-0 truncate">{p.title}</span>
            {detail && (
              <span className="ml-auto shrink-0 truncate text-[11px] text-muted-foreground">
                {detail}
              </span>
            )}
          </>
        );
        return (
          <li key={`${p.pageId}@${p.commitId ?? ""}`}>
            {p.href ? (
              <Link
                href={p.href}
                title={openTitle(p)}
                className="flex min-w-0 items-center gap-2 rounded px-1 py-0.5 hover:bg-muted/60"
              >
                {content}
              </Link>
            ) : (
              <span className="flex min-w-0 items-center gap-2 px-1 py-0.5">
                {content}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// What the model was told for a run, version by version.
export function GroundedIn({ context }: { context: IntelligenceContextUse[] }) {
  const href = useContextHref();
  if (!context.length) return null;
  return (
    <Collapsible className="rounded-md border bg-muted/20 px-3 py-2 text-[13px]">
      <CollapsibleTrigger className="flex w-full cursor-pointer items-center gap-2 text-left text-[13px] font-normal text-muted-foreground select-none">
        <BookOpen aria-hidden className="size-3.5" />
        {tr(
          {
            one: "Grounded in {count} Lictory Intelligence Context entry",
            other: "Grounded in {count} Lictory Intelligence Context entries",
          },
          { count: context.length },
        )}
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <ul className="mt-2 space-y-1">
          {context.map((c) => (
            <li key={c.entryId} className="flex items-baseline gap-2">
              <span className="min-w-20 shrink-0 text-xs text-muted-foreground">
                {tr(scopeLabel[c.scope])}
              </span>
              <Link href={href(c)} className="min-w-0 truncate hover:underline">
                {label(c)}
              </Link>
              <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                v{c.version}
                {c.truncated && ` · ${tr("partly included")}`}
              </span>
            </li>
          ))}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  );
}
