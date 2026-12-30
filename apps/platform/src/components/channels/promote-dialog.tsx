import { useEffect, useId, useMemo, useState } from "react";
import { Check } from "lucide-react";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
} from "@ui-sdk/react/combobox";
import { callCapability } from "@lictory/core/capabilities/client";
import { plainExcerpt } from "@lictory/core/channels/shared";
import { sectionHeadings } from "@lictory/core/contracts/readiness";
import { identifier, typeOf } from "@lictory/core/lib/work-items";
import { paths } from "@lictory/core/lib/paths";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { Checkbox } from "@lictory/ui/checkbox";
import { dropdownContentClass, dropdownItemClass } from "@lictory/ui/dropdown";
import { Input, inputClass } from "@lictory/ui/input";
import { popupContainer } from "@lictory/ui/popup";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@lictory/ui/select";
import { toast } from "@lictory/ui/toast";
import { Dialog, Field } from "@lictory/platform/components/spaces/dialog";
import { mayName } from "@lictory/platform/components/workspace/readers";
import {
  useItemView,
  useWorkspace,
} from "@lictory/platform/components/workspace/provider";
import { useRouter } from "@lictory/platform/lib/navigation";
import type {
  ChannelRow,
  MessageRow,
} from "@lictory/platform/components/channels/data";
import type { PromotionChoice } from "@lictory/platform/components/channels/message";
import { msg, tr, type Message } from "@lictory/core/i18n/text";

// Promotion: a message (or its thread) becomes a proposal, a decision or a
// discussion on a specification. The server runs the work item command with
// its own permissions, quotes the message with a link back, and leaves a
// card in the thread; nothing is predicted (decisions are people's acts).

const titles: Record<PromotionChoice, Message> = {
  proposal: msg("Promote to proposal"),
  decision: msg("Record a decision"),
  discussion: msg("Discuss on a specification"),
};

// Results the specification search shows at once; typing narrows them.
const MAX_RESULTS = 30;
// The section choice for the whole text (headings are trimmed, so never
// this).
const WHOLE_TEXT = " ";
// The longest section the promotion accepts.
const MAX_SECTION = 200;

export function PromoteDialog({
  kind,
  message,
  channel,
  onClose,
}: {
  kind: PromotionChoice;
  message: MessageRow;
  channel: Pick<ChannelRow, "id" | "projectId">;
  onClose: () => void;
}) {
  const { organization, projects, items, delivery, directory, capabilitiesIn } =
    useWorkspace();
  const router = useRouter();
  const ids = {
    title: useId(),
    body: useId(),
    specification: useId(),
    section: useId(),
  };
  const firstLine = plainExcerpt(message.body, 240);
  const [title, setTitle] = useState(firstLine);
  const [body, setBody] = useState("");
  const inThread = message.replyCount > 0 || Boolean(message.threadRootId);
  const [includeThread, setIncludeThread] = useState(inThread);
  const [blocking, setBlocking] = useState(false);
  const editable = projects.filter(
    (p) => !p.archivedAt && capabilitiesIn(p.id).editSpecifications,
  );
  // A project channel's own project first, when the person can edit it.
  const [projectId, setProjectId] = useState(
    () =>
      editable.find((p) => p.id === channel.projectId)?.id ??
      editable[0]?.id ??
      "",
  );
  // Specification-backed items for decisions and discussions: the channel's
  // project first, then the most recently updated.
  const specItems = useMemo(
    () =>
      items
        .filter(
          (i) =>
            !i.archivedAt &&
            typeOf(delivery, i).hasSpecification &&
            mayName(directory, channel.projectId, i.projectId),
        )
        .sort(
          (a, b) =>
            Number(b.projectId === channel.projectId) -
              Number(a.projectId === channel.projectId) ||
            b.updatedAt.localeCompare(a.updatedAt),
        ),
    [items, delivery, directory, channel.projectId],
  );
  const [workItemId, setWorkItemId] = useState("");
  const [section, setSection] = useState("");
  const [error, setError] = useState("");
  // One promotion per dialog: a repeated submit replays the first (a
  // refused one wrote nothing, so a corrected retry is new).
  const [mutationId] = useState(() => crypto.randomUUID());
  const [sending, setSending] = useState(false);
  const keyOf = useMemo(() => {
    const byId = new Map(projects.map((p) => [p.id, p]));
    return (item: SpecItem) =>
      identifier(byId.get(item.projectId), item.number);
  }, [projects]);
  const submit = async () => {
    if (sending) return;
    setError("");
    setSending(true);
    const source = {
      organizationId: organization.id,
      channelId: channel.id,
      messageId: message.id,
      includeThread,
      mutationId,
    };
    try {
      const result =
        kind === "proposal"
          ? await callCapability<{ key: string | null }>(
              "promoteMessageToProposal",
              { ...source, projectId, title: title.trim() },
            )
          : kind === "decision"
            ? await callCapability<{ key: string | null }>(
                "promoteMessageToDecision",
                {
                  ...source,
                  workItemId,
                  title: title.trim(),
                  ...(body.trim() ? { body: body.trim() } : {}),
                },
              )
            : await callCapability<{ key: string | null }>(
                "promoteMessageToDiscussion",
                {
                  ...source,
                  workItemId,
                  section,
                  blocking,
                  ...(body.trim() ? { note: body.trim() } : {}),
                },
              );
      // The key comes from the server: a new proposal has not synchronized
      // yet.
      const { key } = result;
      toast({
        title:
          kind === "proposal"
            ? tr("Proposal created")
            : kind === "decision"
              ? tr("Decision recorded")
              : tr("Discussion opened"),
        type: "success",
        ...(key
          ? {
              action: {
                label: tr("Open"),
                onAction: () =>
                  router.push(paths.itemByKey(organization.slug, key)),
              },
            }
          : {}),
      });
      onClose();
    } catch (e) {
      setSending(false);
      setError(e instanceof Error ? e.message : tr("Promotion failed."));
    }
  };
  const ready =
    kind === "proposal"
      ? Boolean(projectId && title.trim())
      : kind === "decision"
        ? Boolean(workItemId && title.trim())
        : Boolean(workItemId);
  return (
    <Dialog
      title={tr(titles[kind])}
      description={
        kind === "decision"
          ? tr("Recorded on the specification's current revision.")
          : undefined
      }
      onClose={onClose}
      onSubmit={() => {
        if (ready) void submit();
      }}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" disabled={!ready || sending}>
            {kind === "proposal"
              ? tr("Create proposal")
              : kind === "decision"
                ? tr("Record decision")
                : tr("Open discussion")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <blockquote className="line-clamp-4 border-l-2 pl-3 text-[13px] text-muted-foreground">
          {plainExcerpt(message.body, 600)}
        </blockquote>
        {kind === "proposal" ? (
          <Field label={tr("Project")}>
            {editable.length ? (
              <Select value={projectId} onValueChange={setProjectId}>
                <SelectTrigger aria-label={tr("Project")} className="w-full">
                  <SelectValue placeholder={tr("Choose a project")} />
                </SelectTrigger>
                <SelectContent>
                  {editable.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <p className="text-[13px] text-muted-foreground">
                {tr(
                  "No project lets you create proposals. Ask a project administrator for a discipline that edits specifications.",
                )}
              </p>
            )}
          </Field>
        ) : (
          <>
            <Field label={tr("Specification")} htmlFor={ids.specification}>
              <SpecificationPicker
                id={ids.specification}
                items={specItems}
                keyOf={keyOf}
                value={workItemId}
                onChange={(id) => {
                  setWorkItemId(id);
                  setSection("");
                }}
              />
            </Field>
            {kind === "discussion" && workItemId && (
              <SectionField
                key={workItemId}
                id={ids.section}
                workItemId={workItemId}
                value={section}
                onChange={setSection}
              />
            )}
          </>
        )}
        {kind !== "discussion" && (
          <Field
            label={kind === "decision" ? tr("Decision") : tr("Title")}
            htmlFor={ids.title}
          >
            <Input
              id={ids.title}
              value={title}
              maxLength={240}
              onChange={(e) => setTitle(e.target.value)}
              data-autofocus
            />
          </Field>
        )}
        {kind !== "proposal" && (
          <Field
            label={kind === "decision" ? tr("Why") : tr("Your note")}
            htmlFor={ids.body}
            optional
          >
            <textarea
              id={ids.body}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={3}
              className="w-full rounded-lg border border-input bg-card px-3.5 py-2 text-[14px] outline-none focus:border-primary/60 focus:ring-3 focus:ring-primary/10"
            />
          </Field>
        )}
        <div className="flex flex-col gap-2 text-[13px]">
          {inThread && (
            <label className="flex items-center gap-2">
              <Checkbox
                checked={includeThread}
                onCheckedChange={(checked) =>
                  setIncludeThread(checked === true)
                }
              />
              {tr("Quote the whole thread")}
            </label>
          )}
          {kind === "discussion" && (
            <label className="flex items-center gap-2">
              <Checkbox
                checked={blocking}
                onCheckedChange={(checked) => setBlocking(checked === true)}
              />
              {tr("Blocks readiness until resolved")}
            </label>
          )}
        </div>
        {error && (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

type SpecItem = ReturnType<typeof useWorkspace>["items"][number];

// Searchable over every active specification-backed item (by key or title);
// the list shows the first matches in the order given.
function SpecificationPicker({
  id,
  items,
  keyOf,
  value,
  onChange,
}: {
  id: string;
  items: SpecItem[];
  keyOf: (item: SpecItem) => string;
  value: string;
  onChange: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [field, setField] = useState<HTMLDivElement | null>(null);
  const chosen = items.find((i) => i.id === value);
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items
      .filter(
        (i) =>
          !needle ||
          keyOf(i).toLowerCase().includes(needle) ||
          i.title.toLowerCase().includes(needle),
      )
      .slice(0, MAX_RESULTS);
  }, [items, query, keyOf]);
  return (
    <Combobox<string>
      container={popupContainer()}
      value={value || null}
      onValueChange={(next) => onChange(next ?? "")}
      query={open ? query : chosen ? `${keyOf(chosen)} ${chosen.title}` : ""}
      onQueryChange={(next, details) => {
        if (details.reason === "input-change") setQuery(next);
        if (details.reason === "input-change" && !next) onChange("");
      }}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
      filter={false}
      autoHighlight="always"
    >
      <div ref={setField}>
        <ComboboxInput
          id={id}
          placeholder={tr("Search by key or title…")}
          autoComplete="off"
          spellCheck={false}
          className={inputClass}
          onFocus={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && open) {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
            }
            if (event.key === "Enter" && !matches.length)
              event.preventDefault();
          }}
        />
      </div>
      <ComboboxContent
        anchor={field}
        align="start"
        sideOffset={4}
        collisionPadding={8}
        style={{
          width: "var(--anchor-width)",
          maxHeight: "var(--available-height)",
        }}
        className={cn(dropdownContentClass, "flex min-w-0 flex-col")}
      >
        <ComboboxEmpty className="text-center text-xs text-muted-foreground data-empty:px-2 data-empty:py-3">
          {tr("No specifications match.")}
        </ComboboxEmpty>
        <ComboboxList className="max-h-64 min-h-0 flex-1 overflow-y-auto p-1 outline-none">
          {matches.map((item) => (
            <ComboboxItem
              key={item.id}
              value={item.id}
              label={item.title}
              className={dropdownItemClass}
            >
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                {keyOf(item)}
              </span>
              <span className="min-w-0 flex-1 truncate">{item.title}</span>
              <ComboboxItemIndicator className="shrink-0">
                <Check className="size-3.5" aria-hidden />
              </ComboboxItemIndicator>
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

// The headings of the item's current revision, the sections the server
// accepts as an anchor; hidden until the revision has loaded or when the
// text has none.
function SectionField({
  id,
  workItemId,
  value,
  onChange,
}: {
  id: string;
  workItemId: string;
  value: string;
  onChange: (section: string) => void;
}) {
  const { entities } = useItemView(workItemId);
  const headings = useMemo(() => {
    let current: { number: number; content: string } | undefined;
    for (const e of entities)
      if (
        e.type === "revision" &&
        e.workItemId === workItemId &&
        (!current || e.number > current.number)
      )
        current = e;
    return current
      ? sectionHeadings(current.content).filter((h) => h.length <= MAX_SECTION)
      : [];
  }, [entities, workItemId]);
  // A newer revision may drop the chosen heading: back to the whole text.
  const stale = Boolean(value) && !headings.includes(value);
  useEffect(() => {
    if (stale) onChange("");
  }, [stale, onChange]);
  if (!headings.length) return null;
  return (
    <Field label={tr("Section")} htmlFor={id} optional>
      <Select
        value={value || WHOLE_TEXT}
        onValueChange={(next) => onChange(next === WHOLE_TEXT ? "" : next)}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={WHOLE_TEXT}>
            {tr("Whole specification")}
          </SelectItem>
          {headings.map((heading) => (
            <SelectItem key={heading} value={heading}>
              {heading}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
