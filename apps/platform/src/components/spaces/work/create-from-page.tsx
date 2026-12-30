import { useId, useMemo, useRef, useState } from "react";
import { CircleAlert, ExternalLink, Info } from "lucide-react";
import { callCapability } from "@lictory/core/capabilities/client";
import {
  PAGE_SOURCE_QUOTE_MAX,
  PROTOCOL,
  type Command,
} from "@lictory/core/contracts/protocol";
import { formatReference } from "@lictory/core/contracts/references";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import {
  enabledTypes,
  identifier,
  isTopLevel,
  typeLevels,
} from "@lictory/core/lib/work-items";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import { Input } from "@lictory/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@lictory/ui/select";
import { Link } from "@lictory/platform/lib/navigation";
import { MarkdownEditor } from "@lictory/platform/components/editor/markdown-editor";
import { isMembersOnly } from "@lictory/platform/components/workspace/readers";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { TypeIcon } from "@lictory/platform/components/items/icons";
import type { Space, SpacePage } from "@lictory/platform/data/spaces";
import {
  Dialog,
  Field,
  SegmentedChoice,
  choiceCardClass,
} from "@lictory/platform/components/spaces/dialog";
import type { DraftAnchor } from "@lictory/platform/components/spaces/work/draft-insert";
import { errorText, tr, trServer } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

// Work from committed page text (a selection or a task): a person writes a
// work item, or asks Litto to draft proposals from the text and picks which
// to create. Every item created here records its source (page, commit,
// top-level block and the quote) with the item. The quote is copied into
// the item, whose readers may differ from the page's, which the dialog
// says before anything is created. Nothing is created without an explicit
// choice; afterwards the page can refer to the new items (an ordinary,
// visible edit of its draft) when the person can edit it.

export type CreateFromPageRequest = {
  origin: "selection" | "task";
  quote: string;
  title: string;
  // The top-level block holding the text (the source's block).
  topBlockId: string | null;
  // Where the page would mention the new items.
  anchor: DraftAnchor;
  mode: "write" | "draft";
};

export type CreatedItem = {
  workItemId: string;
  key: string;
  title: string;
  href: string;
};

type Draft = {
  title: string;
  problem: string;
  openQuestions: string[];
  inferences: string[];
  description: string;
};
type Drafted = {
  drafts: Draft[];
  truncated: boolean;
  filtered: { drafts: number; citations: number };
};

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

export function CreateFromPageDialog({
  request,
  space,
  page,
  commit,
  canInsert,
  onInsert,
  onClose,
}: {
  request: CreateFromPageRequest;
  space: Space;
  page: SpacePage;
  commit: { id: string; title: string; version: number | undefined };
  canInsert: boolean;
  onInsert: (items: CreatedItem[], anchor: DraftAnchor) => void;
  onClose: () => void;
}) {
  const {
    organization,
    projects,
    delivery,
    directory,
    capabilitiesIn,
    applyConfirmed,
  } = useWorkspace();
  const creatable = projects.filter((p) => {
    if (p.archivedAt) return false;
    const c = capabilitiesIn(p.id);
    return c.editSpecifications || c.changeProperties;
  });
  const [mode, setMode] = useState<"write" | "draft">(
    request.mode === "draft" ? "draft" : "write",
  );
  const drafting = mode === "draft";
  const projectsHere = drafting
    ? creatable.filter((p) => capabilitiesIn(p.id).editSpecifications)
    : creatable;
  const [projectId, setProjectId] = useState<string>(
    (projectsHere.find((p) => p.id === space.projectId) ?? projectsHere[0])
      ?.id ?? "",
  );
  const project = projectsHere.find((p) => p.id === projectId);
  const capabilities = capabilitiesIn(projectId);
  const types = enabledTypes(delivery, projectId).filter((t) =>
    t.hasSpecification
      ? capabilities.editSpecifications
      : capabilities.editSpecifications || capabilities.changeProperties,
  );
  const preferred =
    request.origin === "task"
      ? (types.find((t) => !t.hasSpecification && !isTopLevel(t)) ??
        types.find((t) => t.level === typeLevels.task))
      : (types.find(
          (t) => t.hasSpecification && t.level === typeLevels.story,
        ) ?? types.find((t) => !isTopLevel(t)));
  const [typeId, setTypeId] = useState<string>();
  const type = types.find((t) => t.id === typeId) ?? preferred ?? types[0];
  const proposalType = types.find(
    (t) => t.hasSpecification && t.level === typeLevels.story,
  );

  const pageVersion = commit.version
    ? tr("{page} (version {version})", {
        page: commit.title,
        version: commit.version,
      })
    : commit.title;
  // Part of the item's description, in the language of the person who
  // writes it.
  const sourceLine = tr("Source: {page}", {
    page: formatReference(
      { kind: "page", id: page.id, commitId: commit.id },
      pageVersion,
    ),
  });
  const quoted = request.quote
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");
  const [title, setTitle] = useState(request.title);
  const [description, setDescription] = useState(`${quoted}\n\n${sourceLine}`);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const [created, setCreated] = useState<CreatedItem[] | null>(null);
  const [drafted, setDrafted] = useState<Drafted | null>(null);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  // One mutation id per item to create: a retry after a lost answer
  // returns the same item instead of creating a second one.
  const attempts = useRef(
    new Map<string, { id: string; workItemId: string }>(),
  );
  const titleId = useId();

  const source = useMemo(
    () => ({
      pageId: page.id,
      commitId: commit.id,
      ...(request.topBlockId ? { blockId: request.topBlockId } : {}),
      // Exactly the page's text (the server verifies it): a long quote is
      // cut, never given an ellipsis that is not in the page.
      quote: request.quote.trim().slice(0, PAGE_SOURCE_QUOTE_MAX).trimEnd(),
    }),
    [page.id, commit.id, request.topBlockId, request.quote],
  );

  const createOne = async (
    attemptKey: string,
    fields: { typeId: string; title: string; description: string },
  ): Promise<CreatedItem> => {
    const attempt = attempts.current.get(attemptKey) ?? {
      id: crypto.randomUUID(),
      workItemId: crypto.randomUUID(),
    };
    attempts.current.set(attemptKey, attempt);
    const command: Command = {
      type: "createWorkItem",
      projectId,
      workItemId: attempt.workItemId,
      typeId: fields.typeId,
      teamId: null,
      parentId: null,
      title: fields.title,
      description: fields.description || undefined,
      source,
    };
    await applyConfirmed({
      protocol: PROTOCOL,
      id: attempt.id,
      organizationId: organization.id,
      command,
    });
    return {
      workItemId: attempt.workItemId,
      key: project ? `${project.key}-…` : "",
      title: fields.title,
      href: project
        ? paths.item(organization.slug, project.key, attempt.workItemId)
        : "",
    };
  };

  const submitWrite = async () => {
    if (!type || !title.trim() || pending) return;
    setPending(true);
    setError(undefined);
    try {
      const item = await createOne(`write:${projectId}`, {
        typeId: type.id,
        title: title.trim(),
        description: description.trim(),
      });
      setCreated([item]);
    } catch (e) {
      setError(errorText(e, tr("The work item was not created.")));
    } finally {
      setPending(false);
    }
  };

  const draft = async () => {
    if (!projectId || pending) return;
    setPending(true);
    setError(undefined);
    setDrafted(null);
    setChosen(new Set());
    try {
      const result = await callCapability<Drafted>("draftProposals", {
        organizationId: organization.id,
        projectId,
        sources: [
          {
            // Read by the model, not by a person.
            label: `${commit.title}${commit.version ? ` (version ${commit.version})` : ""}`,
            text: request.quote,
          },
        ],
      });
      setDrafted(result);
    } catch (e) {
      setError(
        e instanceof Error
          ? tr("{message} You can write the work item yourself instead.", {
              message: trServer(e.message),
            })
          : tr(
              "Litto could not draft proposals right now. You can write the work item yourself instead.",
            ),
      );
    } finally {
      setPending(false);
    }
  };

  const createChosen = async () => {
    if (!drafted || !proposalType || !chosen.size || pending) return;
    setPending(true);
    setError(undefined);
    const made: CreatedItem[] = [];
    const failed: { index: number; reason: string }[] = [];
    for (const index of [...chosen].sort((a, b) => a - b)) {
      const d = drafted.drafts[index]!;
      try {
        made.push(
          await createOne(`draft:${projectId}:${index}`, {
            typeId: proposalType.id,
            title: d.title,
            description: `${d.description.trim()}\n\n${sourceLine}`,
          }),
        );
      } catch (e) {
        failed.push({
          index,
          reason: `“${d.title}”: ${errorText(e, tr("not created"))}`,
        });
      }
    }
    setPending(false);
    if (made.length) setCreated((c) => [...(c ?? []), ...made]);
    // Partial success is kept: what was created stays created, and creating
    // again retries only what failed (with the same mutation ids).
    setChosen(new Set(failed.map((f) => f.index)));
    const reasons = failed.map((f) => f.reason).join("; ");
    setError(
      failed.length
        ? made.length
          ? tr(
              "{count} created. Not created: {reasons}. Create again to retry.",
              { count: made.length, reasons },
            )
          : tr("Not created: {reasons}. Create again to retry.", { reasons })
        : undefined,
    );
  };

  // Keys are assigned by the server; show them once the items synchronize.
  const { items } = useWorkspace();
  const resolved = (created ?? []).map((c) => {
    const item = items.find((i) => i.id === c.workItemId);
    const key = item ? identifier(project, item.number) : null;
    return {
      ...c,
      key: key ?? c.key,
      href:
        key && project
          ? paths.item(organization.slug, project.key, key)
          : c.href,
      known: Boolean(item),
    };
  });

  if (created && !error)
    return (
      <Dialog
        title={
          resolved.length === 1
            ? resolved[0]!.known
              ? tr("{item} created", { item: resolved[0]!.key })
              : tr("Work item created")
            : tr("{count} work items created", { count: resolved.length })
        }
        onClose={onClose}
        width="max-w-md"
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>
              {tr("Done")}
            </Button>
            {canInsert && (
              <Button
                disabled={resolved.some((r) => !r.known)}
                onClick={() =>
                  onInsert(
                    resolved.map((r) => ({ ...r })),
                    request.anchor,
                  )
                }
              >
                {tr("Add to the page")}
              </Button>
            )}
          </>
        }
      >
        <ul className="space-y-1" data-testid="created-from-page">
          {resolved.map((r) => (
            <li
              key={r.workItemId}
              className="flex items-center gap-2 text-[13px]"
            >
              <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">
                {r.known ? r.key : "…"}
              </span>
              <Link
                href={r.href}
                className="min-w-0 flex-1 truncate font-medium hover:underline"
              >
                {r.title}
              </Link>
              <ExternalLink
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-hidden
              />
            </li>
          ))}
        </ul>
      </Dialog>
    );

  const restricted = space.accessMode === "restricted";
  // More people read the project than the page the text comes from.
  const wider =
    restricted ||
    (isMembersOnly(directory, space.projectId) &&
      projectId !== space.projectId);
  const readers = isMembersOnly(directory, projectId)
    ? tr("its members")
    : tr("everyone in {organization}", {
        organization: organization.name,
      });
  const disclosure = (
    <p
      className={cn(
        "flex gap-2 rounded-lg px-3 py-2 text-xs leading-5",
        wider
          ? "bg-warning/8 text-foreground ring-1 ring-warning/25 ring-inset"
          : "bg-muted text-muted-foreground",
      )}
    >
      {wider ? (
        <CircleAlert
          className="mt-0.5 size-3.5 shrink-0 text-warning"
          aria-hidden
        />
      ) : (
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      )}
      <span>
        {restricted
          ? project
            ? tr(
                "{space} is restricted, but the quoted text is copied into {project}, where {readers} can read it.",
                { space: space.name, project: project.key, readers },
              )
            : tr(
                "{space} is restricted, but the quoted text is copied into the project, where {readers} can read it.",
                { space: space.name, readers },
              )
          : project
            ? tr(
                "The quoted text is copied into {project}, where {readers} can read it.",
                { project: project.key, readers },
              )
            : tr(
                "The quoted text is copied into the project, where {readers} can read it.",
                { readers },
              )}
        {drafting && " "}
        {drafting &&
          tr(
            "Drafting sends it to your organization’s AI provider; it is not stored.",
          )}
      </span>
    </p>
  );

  const sourcePage = (
    <span className="font-medium text-foreground">{pageVersion}</span>
  );
  const projectField = (
    <Field label={tr("Project")}>
      <Select
        value={projectId}
        onValueChange={(value) => {
          setProjectId(value);
          setTypeId(undefined);
          setDrafted(null);
          setChosen(new Set());
        }}
      >
        <SelectTrigger aria-label={tr("Project")} className="w-full">
          <SelectValue placeholder={tr("Choose a project")} />
        </SelectTrigger>
        <SelectContent>
          {projectsHere.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );

  return (
    <Dialog
      title={
        drafting ? tr("Draft proposals with Litto") : tr("Create work item")
      }
      description={
        <>
          {request.origin === "task"
            ? rich("From a task in {page}.", { page: sourcePage })
            : rich("From text in {page}.", { page: sourcePage })}
        </>
      }
      onClose={onClose}
      onSubmit={() =>
        void (drafting ? (drafted ? createChosen() : draft()) : submitWrite())
      }
      width="max-w-xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          {drafting ? (
            drafted ? (
              <>
                <Button
                  variant="secondary"
                  disabled={pending}
                  onClick={() => void draft()}
                >
                  {tr("Draft again")}
                </Button>
                <Button
                  type="submit"
                  disabled={pending || !chosen.size || !proposalType}
                >
                  {pending
                    ? tr("Creating…")
                    : chosen.size
                      ? tr(
                          {
                            one: "Create {count} proposal",
                            other: "Create {count} proposals",
                          },
                          { count: chosen.size },
                        )
                      : tr("Choose drafts to create")}
                </Button>
              </>
            ) : (
              <Button type="submit" disabled={pending || !projectId}>
                {pending ? tr("Drafting…") : tr("Draft proposals")}
              </Button>
            )
          ) : (
            <Button type="submit" disabled={pending || !type || !title.trim()}>
              {pending ? tr("Creating…") : tr("Create work item")}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <SegmentedChoice
          label={tr("How")}
          name="create-from-page-mode"
          value={mode}
          options={[
            { value: "write", label: tr("Write it") },
            { value: "draft", label: tr("Draft with Litto") },
          ]}
          onChange={(value) => {
            setMode(value);
            setError(undefined);
            if (
              value === "draft" &&
              !projectsHere.some((p) => p.id === projectId)
            )
              setProjectId(
                creatable.find((p) => capabilitiesIn(p.id).editSpecifications)
                  ?.id ?? "",
              );
          }}
        />
        {/* Written by hand, the quote is in the description below (what
            is saved); Litto reads it as shown here. */}
        {(drafting || !projectsHere.length) && (
          <blockquote className="max-h-32 overflow-y-auto rounded-lg border-l-2 border-foreground/15 bg-muted/50 px-3 py-2 text-[13px] leading-5 whitespace-pre-line text-muted-foreground">
            {clip(request.quote, 1200)}
          </blockquote>
        )}
        {!projectsHere.length ? (
          <p className="text-[13px] text-muted-foreground">
            {drafting
              ? tr(
                  "Your disciplines cannot create proposals in any project. Ask a project administrator.",
                )
              : tr(
                  "Your disciplines cannot create work items in any project. Ask a project administrator.",
                )}
          </p>
        ) : drafting ? (
          <>
            {projectField}
            {drafted && (
              <fieldset
                className="space-y-2"
                aria-describedby={`${titleId}-drafts`}
              >
                <legend className="text-xs font-medium">
                  {tr("Choose the proposals to create")}
                </legend>
                <p
                  id={`${titleId}-drafts`}
                  className="text-xs text-muted-foreground"
                >
                  {tr("Created as draft proposals in {project}.", {
                    project: project?.name ?? "",
                  })}
                  {drafted.filtered.drafts > 0 && " "}
                  {drafted.filtered.drafts > 0 &&
                    tr(
                      {
                        one: "{count} draft was left out because it cited nothing from the text.",
                        other:
                          "{count} drafts were left out because they cited nothing from the text.",
                      },
                      { count: drafted.filtered.drafts },
                    )}
                  {drafted.truncated && " "}
                  {drafted.truncated &&
                    tr("The text was too long; only its beginning was read.")}
                </p>
                {drafted.drafts.length ? (
                  drafted.drafts.map((d, index) => (
                    <label key={index} className={choiceCardClass}>
                      <Checkbox
                        checked={chosen.has(index)}
                        onCheckedChange={(checked) =>
                          setChosen((current) => {
                            const next = new Set(current);
                            if (checked === true) next.add(index);
                            else next.delete(index);
                            return next;
                          })
                        }
                        className="mt-0.5"
                      />
                      <span className="min-w-0">
                        <span className="block font-medium">{d.title}</span>
                        <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                          {clip(d.problem, 240)}
                        </span>
                        {(d.openQuestions.length > 0 ||
                          d.inferences.length > 0) && (
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            {[
                              d.openQuestions.length &&
                                tr(
                                  {
                                    one: "{count} open question",
                                    other: "{count} open questions",
                                  },
                                  { count: d.openQuestions.length },
                                ),
                              d.inferences.length &&
                                tr("{count} inferred, not stated", {
                                  count: d.inferences.length,
                                }),
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        )}
                      </span>
                    </label>
                  ))
                ) : (
                  <p className="text-[13px] text-muted-foreground">
                    {tr("Litto found nothing to propose in this text.")}
                  </p>
                )}
              </fieldset>
            )}
          </>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              {projectField}
              <Field label={tr("Type")}>
                <Select value={type?.id ?? ""} onValueChange={setTypeId}>
                  <SelectTrigger aria-label={tr("Type")} className="w-full">
                    <SelectValue placeholder={tr("Choose a type")} />
                  </SelectTrigger>
                  <SelectContent>
                    {types.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        <span className="inline-flex items-center gap-1.5">
                          <TypeIcon type={t} />
                          {t.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field label={tr("Title")} htmlFor={titleId}>
              <Input
                id={titleId}
                data-autofocus
                value={title}
                maxLength={240}
                onChange={(e) => setTitle(e.target.value)}
                autoComplete="off"
              />
            </Field>
            <div className="space-y-1.5">
              <p className="text-xs font-medium">{tr("Description")}</p>
              <MarkdownEditor
                value={description}
                onValueChange={setDescription}
                aria-label={tr("Description")}
                compact
                minHeight="5rem"
                maxHeight="15rem"
              />
            </div>
            {type && (
              <p className="text-xs text-muted-foreground">
                {type.hasSpecification
                  ? tr("Starts as a draft proposal.")
                  : tr("Goes straight to delivery.")}
              </p>
            )}
          </>
        )}
        {projectsHere.length > 0 && disclosure}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
