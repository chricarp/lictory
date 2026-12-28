import { useId, useMemo, useState } from "react";
import { FileText } from "lucide-react";
import { paths } from "@lictory/core/lib/paths";
import { spaceLevelAtLeast } from "@lictory/core/contracts/protocol";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { Button } from "@lictory/ui/button";
import { Input } from "@lictory/ui/input";
import { Link } from "@lictory/platform/lib/navigation";
import { mayName } from "@lictory/platform/components/workspace/readers";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import {
  usePageHistory,
  useSpaces,
} from "@lictory/platform/components/spaces/store";
import { Dialog } from "@lictory/platform/components/spaces/dialog";
import { errorText, tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// "Add to a page" on a recorded decision: proposes a change to a page I can
// edit that appends the decision as a card, as a page branch and pull
// request opened from the item's revision. The published page never
// changes here; the space's reviewers (or its editors, in a Direct space)
// merge it. The decision's text stays in Work; the page shows it live.

type Decision = { id: string; title: string; revisionId: string | null };

const LIMIT = 30;

export function AddDecisionToPage({
  decision,
  workItemId,
  revisionId,
  onClose,
}: {
  decision: Decision;
  workItemId: string;
  // The item revision the proposal is opened from.
  revisionId: string;
  onClose: () => void;
}) {
  const { organization, items, directory, mutateConfirmed } = useWorkspace();
  const projectId = items.find((i) => i.id === workItemId)?.projectId;
  const { index, levelOf } = useSpaces();
  const [query, setQuery] = useState("");
  const [pageId, setPageId] = useState<string>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [proposed, setProposed] = useState<string>();
  const listId = useId();
  const history = usePageHistory(pageId);

  const pages = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...index.pageById.values()]
      .filter((p) => {
        const space = index.spaceById.get(p.spaceId);
        return (
          space &&
          !space.archivedAt &&
          !p.archivedAt &&
          // The page tells its readers what was decided.
          mayName(directory, space.projectId, projectId) &&
          spaceLevelAtLeast(levelOf(space.id), "edit") &&
          (!q || p.title.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => a.title.localeCompare(b.title))
      .slice(0, LIMIT)
      .map((p) => ({ page: p, space: index.spaceById.get(p.spaceId)! }));
  }, [index, levelOf, query, directory, projectId]);
  const chosen = pages.find((p) => p.page.id === pageId) ?? null;
  const head = history.head;

  const propose = async () => {
    if (!chosen || !head || pending) return;
    setPending(true);
    setError(undefined);
    const blocks = [
      ...((head.content.content as Record<string, unknown>[] | undefined) ??
        []),
    ];
    // An empty last paragraph is replaced rather than kept above the card.
    const last = blocks.at(-1);
    if (last?.type === "paragraph" && !last.content) blocks.pop();
    const branchId = crypto.randomUUID();
    const pullRequestId = crypto.randomUUID();
    try {
      await mutateConfirmed({
        type: "proposePageChange",
        pageId: chosen.page.id,
        branchId,
        pullRequestId,
        title: head.title,
        content: {
          ...head.content,
          content: [
            ...blocks,
            {
              type: "paragraph",
              content: [
                {
                  type: "decisionRef",
                  attrs: { decisionId: decision.id, label: decision.title },
                },
              ],
            },
          ],
        } as unknown as Record<string, never>,
        message: `Add decision: ${decision.title}`.slice(0, 2000),
        origin: { workItemId, revisionId },
      });
      setProposed(
        `${paths.spacePage(organization.slug, chosen.space.slug, chosen.page.id)}/history?view=pulls&pr=${pullRequestId}`,
      );
    } catch (e) {
      setError(errorText(e, tr("The change could not be proposed.")));
    } finally {
      setPending(false);
    }
  };

  if (proposed && chosen)
    return (
      <Dialog
        title={tr("Change proposed")}
        onClose={onClose}
        width="max-w-md"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>
              {tr("Done")}
            </Button>
            <Button render={<Link href={proposed} />}>
              {tr("Open the pull request")}
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-muted-foreground">
          {tr("“{page}” gets the decision once the pull request is merged.", {
            page: chosen.page.title,
          })}
        </p>
      </Dialog>
    );

  return (
    <Dialog
      title={tr("Add the decision to a page")}
      description={
        <>
          {rich("Proposes adding {decision} to the end of a page.", {
            decision: (
              <span className="font-medium text-foreground">
                “{decision.title}”
              </span>
            ),
          })}
        </>
      }
      onClose={onClose}
      onSubmit={() => void propose()}
      width="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" disabled={!chosen || !head || pending}>
            {pending ? tr("Proposing…") : tr("Propose change")}
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        <Input
          data-autofocus
          aria-label={tr("Find a page")}
          aria-controls={listId}
          value={query}
          placeholder={tr("Find a page you can edit")}
          onChange={(e) => setQuery(e.target.value)}
        />
        {pages.length ? (
          <RadioGroup<string>
            id={listId}
            value={pageId ?? null}
            onValueChange={(next) => {
              if (next !== null) setPageId(next);
            }}
            aria-label={tr("Pages")}
            className="block max-h-72 space-y-0.5 overflow-y-auto"
          >
            {pages.map(({ page, space }) => (
              <Radio
                key={page.id}
                value={page.id}
                className="flex h-auto w-full cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left text-[13px] text-foreground focus-ring outline-none not-data-checked:hover:bg-muted/60 data-checked:bg-muted"
              >
                <FileText
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate font-medium">
                  {page.title}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {space.name}
                </span>
              </Radio>
            ))}
          </RadioGroup>
        ) : (
          <p className="px-1 py-3 text-[13px] text-muted-foreground">
            {query.trim()
              ? tr("No page you can edit matches.")
              : tr("No page you can edit.")}
          </p>
        )}
        {chosen && !head && (
          <p className="text-xs text-muted-foreground">
            {tr("Loading the page…")}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
