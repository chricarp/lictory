import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { BookOpen } from "lucide-react";
import { relativeTime } from "@lictory/core/lib/work-items";
import { Link } from "@lictory/platform/lib/navigation";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { useDecision } from "@lictory/platform/components/spaces/blocks/decisions";
import { tr, trc } from "@lictory/core/i18n/text";

// A recorded Work decision in a page (`decisionRef`) standing alone in its
// paragraph is a card (inside a sentence it is the shared decision chip). The decision's
// text stays canonical in Work (its immutable record); the page shows it as
// it is now, with the item and revision it was recorded on, and says when
// it was archived. What I cannot find is the label stored in the content, as
// plain text. The card follows archiving and restoring done elsewhere
// (decisions.ts reads it again on focus and while visible); when that
// re-read fails it keeps the decision and says it could not be checked.

const cardKey = new PluginKey("decisionCards");

// A paragraph whose only content is one decision reference (and spaces)
// shows it as a card. Recomputed per document, so typing beside a card
// turns it back into a chip at once.
export function decisionCardPlugin() {
  const build = (doc: PMNode) => {
    const decorations: Decoration[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name !== "paragraph") return node.isBlock;
      let found = -1;
      let alone = true;
      node.forEach((child, offset) => {
        if (child.type.name === "decisionRef") {
          if (found >= 0) alone = false;
          found = pos + 1 + offset;
        } else if (!(child.isText && !child.text?.trim())) alone = false;
      });
      if (found >= 0 && alone)
        decorations.push(
          Decoration.node(
            found,
            found + 1,
            { "data-layout": "card" },
            { card: true },
          ),
        );
      return false;
    });
    return DecorationSet.create(doc, decorations);
  };
  return new Plugin({
    key: cardKey,
    state: {
      init: (_, state) => build(state.doc),
      apply: (tr, old) => (tr.docChanged ? build(tr.doc) : old),
    },
    props: {
      decorations: (state) => cardKey.getState(state) as DecorationSet,
    },
  });
}

export function isDecisionCard({ decorations }: ReactNodeViewProps) {
  return decorations.some(
    (d) => (d.spec as { card?: boolean } | undefined)?.card,
  );
}

export function DecisionCardView({ node }: ReactNodeViewProps) {
  const { organization, userId } = useWorkspace();
  const decisionId = node.attrs.decisionId as string | null;
  const label = (node.attrs.label as string | null) ?? tr("Decision");
  const entry = useDecision(userId, organization.id, decisionId);
  const decision = entry.state === "ready" ? entry.decision : null;
  const title = decision?.title ?? label;
  const archived = Boolean(decision?.archivedAt);
  if (entry.state === "missing")
    return (
      <NodeViewWrapper
        as="span"
        data-type="decisionRef"
        contentEditable={false}
      >
        {label}
      </NodeViewWrapper>
    );
  return (
    <NodeViewWrapper
      as="span"
      className="decision-card"
      data-type="decisionRef"
      data-archived={archived || undefined}
      contentEditable={false}
    >
      <span className="decision-card-label">
        <BookOpen className="size-3.5" aria-hidden />
        {tr("Decision")}
        {archived && (
          <span className="decision-card-archived">
            {trc("feminine", "Archived")}
          </span>
        )}
      </span>
      <span className="decision-card-title">
        {decision?.href ? <Link href={decision.href}>{title}</Link> : title}
      </span>
      {decision ? (
        <>
          {decision.excerpt && (
            <span className="decision-card-body">{decision.excerpt}</span>
          )}
          <span className="decision-card-meta">
            {decision.key && (
              <span className="font-mono tabular-nums">{decision.key}</span>
            )}
            {decision.itemTitle && <span>{decision.itemTitle}</span>}
            {decision.revisionNumber !== null && (
              <span>
                {tr("Recorded on revision {number}", {
                  number: decision.revisionNumber,
                })}
              </span>
            )}
            {archived && (
              <span>
                {tr(
                  "Archived: withdrawn from active product knowledge, kept for history",
                )}
              </span>
            )}
            {entry.state === "ready" && entry.stale && (
              // Said in text (not only on hover), so touch and screen
              // readers learn when it was last checked too.
              <span>
                {tr("Couldn’t refresh · last checked {time}", {
                  time: relativeTime(new Date(entry.checkedAt).toISOString()),
                })}
                <button
                  type="button"
                  className="decision-card-retry"
                  onClick={entry.retry}
                >
                  {tr("Retry")}
                </button>
              </span>
            )}
          </span>
        </>
      ) : (
        <span className="decision-card-meta">
          {entry.state === "loading" ? (
            tr("Loading the decision…")
          ) : (
            <>
              {tr("The decision could not be loaded right now.")}
              <button
                type="button"
                className="decision-card-retry"
                onClick={entry.retry}
              >
                {tr("Retry")}
              </button>
            </>
          )}
        </span>
      )}
    </NodeViewWrapper>
  );
}
