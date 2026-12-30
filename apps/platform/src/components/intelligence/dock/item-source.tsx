import { useCallback, useMemo } from "react";
import { identifier } from "@lictory/core/lib/work-items";
import { useItem } from "@lictory/platform/components/items/item-context";
import { useAiRuns } from "@lictory/platform/components/review/ai-review";
import {
  usePublishDockItem,
  type DockItem,
} from "@lictory/platform/components/intelligence/dock/store";
import { tr } from "@lictory/core/i18n/text";

// Rendered inside an open work item: tells the dock which item the person is
// looking at and lets it start and follow the item's Lictory Intelligence
// review (the same durable review run as before; findings open in the item).
export function DockItemSource({
  viewing,
  onOpen,
}: {
  viewing: string | null;
  onOpen: (runId: string) => void;
}) {
  const {
    item,
    project,
    reviewable,
    readOnly,
    capabilities,
    mutateConfirmed,
    revisions,
  } = useItem();
  const runs = useAiRuns("item_review");
  const allowed =
    capabilities.requestReviews || capabilities.editSpecifications;
  const blocked = readOnly
    ? tr("This item is read-only.")
    : !allowed
      ? tr("Your disciplines in this project cannot request reviews.")
      : null;
  const request = useCallback(
    () =>
      mutateConfirmed({
        type: "requestAiReview",
        workItemId: item.id,
        runId: crypto.randomUUID(),
      }).then(() => undefined),
    [mutateConfirmed, item.id],
  );
  const revisionOf = useCallback(
    (run: { contextRevisions: Record<string, string> }) =>
      revisions.find((r) => r.id === run.contextRevisions[item.id])?.number,
    [revisions, item.id],
  );
  const key = identifier(project, item.number);
  const title = item.title;
  const value = useMemo<DockItem>(
    () => ({
      id: item.id,
      key,
      title,
      review: reviewable
        ? { runs, blocked, request, open: onOpen, viewing, revisionOf }
        : null,
    }),
    [
      item.id,
      key,
      title,
      reviewable,
      runs,
      blocked,
      request,
      onOpen,
      viewing,
      revisionOf,
    ],
  );
  usePublishDockItem(value);
  return null;
}
