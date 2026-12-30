import { useId, useMemo, useState } from "react";
import { Check, CircleDashed, FileText, TriangleAlert } from "lucide-react";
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
import {
  promptIsCut,
  type SessionEntity,
} from "@lictory/core/factory/entities";
import { splitFiles } from "@lictory/machine-protocol/files";
import type { WorkItem } from "@lictory/core/contracts/protocol";
import { refinementMeta } from "@lictory/core/lib/work-items";
import { cn } from "@lictory/core/lib/utils";
import { Button } from "@lictory/ui/button";
import { Dialog } from "@lictory/ui/dialog";
import { dropdownContentClass, dropdownItemClass } from "@lictory/ui/dropdown";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { Input, inputClass } from "@lictory/ui/input";
import { popupContainer } from "@lictory/ui/popup";
import { Link, useRouter } from "@lictory/platform/lib/navigation";
import { Place } from "@lictory/platform/components/workspace/place";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { AgentAvatar } from "@lictory/platform/components/identity/actor";
import { useAgentFiles } from "@lictory/platform/components/factory/agent-files";
import {
  Chip,
  useAgentSetup,
} from "@lictory/platform/components/factory/agent-setup";
import {
  canSend,
  ChatField,
  useDraftText,
} from "@lictory/platform/components/factory/chat-field";
import { useItemKey } from "@lictory/platform/components/factory/parts";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useFactory } from "@lictory/platform/components/factory/store";
import {
  QueryState,
  useSettingsQuery,
} from "@lictory/platform/components/settings/factory-fields";
import { useCodeHosts } from "@lictory/platform/components/code/store";
import { useClaimability } from "@lictory/platform/components/claims/claims";
import {
  chosenRepository,
  claimabilityNotice,
  DEFAULT,
  OTHER,
  repositoryChoices,
  startableAgents,
  wordsOf,
} from "@lictory/platform/components/factory/start-session-defaults";
import { errorText, tr } from "@lictory/core/i18n/text";
import { rich } from "@lictory/core/i18n/rich";

export { startableAgents };

// Start an agent session: which agent, what to do, and optionally the work
// item and the repository (one linked to the item's project, picked by
// name, or any address). With an item, the item is the task and the words
// come in addition. The server checks who may start it.

const MAX_PROMPT = 20_000;

type StartSession = {
  onClose: () => void;
  agentId?: string;
  workItemId?: string;
  // Starts again what this session was asked, as it was asked.
  again?: SessionEntity;
};

export function StartSessionDialog(props: StartSession) {
  const { again, onClose } = props;
  const cut = !!again && promptIsCut(again.prompt);
  const whole = useSettingsQuery<{ session: SessionEntity }>(
    "getAgentSession",
    { sessionId: again?.id },
    cut,
  );
  if (!cut) return <StartSessionForm {...props} />;
  if (whole.data)
    return <StartSessionForm {...props} again={whole.data.session} />;
  return (
    <Dialog title={tr("Start agent")} onClose={onClose}>
      <QueryState query={whole} label={tr("Loading the task")} />
    </Dialog>
  );
}

function StartSessionForm({
  onClose,
  agentId: initialAgent,
  workItemId: initialItem,
  again,
}: StartSession) {
  const { organization, userId, items, directory } = useWorkspace();
  const { agents } = useFactory();
  const itemKeyOf = useItemKey();
  const router = useRouter();
  const [agentId, setAgentId] = useState<string | null>(
    again?.agentId ?? initialAgent ?? null,
  );
  const [workItemId, setWorkItemId] = useState<string | null>(
    initialItem ?? null,
  );
  const draftKey = `start:${organization.id}:${userId}:${again?.id ?? initialItem ?? ""}`;
  const [text, setText, forget] = useDraftText(
    draftKey,
    again ? wordsOf(again.prompt, itemKeyOf(again.workItemId)) : "",
  );
  const files = useAgentFiles(
    draftKey,
    again && splitFiles(again.prompt).files,
  );
  const { repositories } = useCodeHosts();
  // A linked repository (by id), the project's default, or an address;
  // null until the person picks one.
  const [repository, setRepository] = useState<string | null>(null);
  const [repositoryUrl, setRepositoryUrl] = useState("");
  const [baseBranch, setBaseBranch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [mutationId] = useState(() => crypto.randomUUID());
  const ids = {
    error: useId(),
    repository: useId(),
    base: useId(),
  };

  const item = workItemId ? items.find((i) => i.id === workItemId) : undefined;
  const choices = useMemo(
    () => repositoryChoices(repositories, item?.projectId ?? null),
    [repositories, item?.projectId],
  );
  const startable = startableAgents(
    agents,
    userId,
    item && { directory, projectId: item.projectId },
  );
  const effectiveAgentId = agentId ?? startable[0]?.id ?? "";
  const {
    choice,
    url: chosenUrl,
    none: noRepository,
  } = chosenRepository(
    choices,
    repositories.length > 0,
    repository,
    repositoryUrl,
  );
  const chosen = startable.find((a) => a.id === effectiveAgentId);
  // A hosted agent works in Lictory itself: it has no repository and no
  // machine to put files on.
  const hosted = chosen?.kind === "hosted";
  const sending = hosted ? undefined : files;
  const setup = useAgentSetup(chosen, {
    projectId: item?.projectId,
    again: again && {
      agentId: again.agentId,
      way: again.way ?? "solo",
      crew: again.crew ?? [],
      model: again.chosenModel,
    },
  });
  const canStart =
    !pending &&
    !!chosen &&
    !setup.problem &&
    (!!item || !!text.trim()) &&
    canSend(text, MAX_PROMPT, sending);
  const submit = async () => {
    if (!canStart) return;
    setPending(true);
    setError(null);
    try {
      const { session } = await callCapability<{ session: SessionEntity }>(
        "startAgentSession",
        {
          organizationId: organization.id,
          agentId: effectiveAgentId,
          prompt: text.trim(),
          ...setup.input,
          ...(sending?.ids.length ? { files: sending.ids } : {}),
          workItemId,
          repositoryUrl: hosted ? null : chosenUrl || null,
          baseBranch: hosted ? null : baseBranch.trim() || null,
          mutationId,
        },
      );
      setup.remember();
      forget();
      sending?.clear();
      onClose();
      router.push(factoryPaths.session(organization.slug, session.id));
    } catch (e) {
      setError(errorText(e, tr("The request failed. Try again.")));
      setPending(false);
    }
  };

  return (
    <Dialog
      title={tr("Start agent")}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" disabled={!canStart}>
            {pending ? tr("Starting…") : tr("Start")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {item && initialItem ? (
          <ItemTask item={item} agentName={chosen?.name ?? tr("The agent")} />
        ) : (
          <WorkItemPicker value={workItemId} onChange={setWorkItemId} />
        )}
        {item && !initialItem && (
          <WorksFrom item={item} agentName={chosen?.name ?? tr("The agent")} />
        )}
        {startable.length ? (
          <Place projectId={item?.projectId}>
            <ChatField
              value={text}
              onValueChange={setText}
              files={sending}
              atMenu={setup.atMenu}
              onSubmit={() => void submit()}
              label={
                item
                  ? tr("Add anything the agent should know (optional)")
                  : tr("What should it do?")
              }
              describedBy={error || setup.problem ? ids.error : undefined}
              placeholder={
                item
                  ? tr("Add anything the agent should know (optional)")
                  : tr("What should it do?")
              }
              maxLength={MAX_PROMPT}
              autoFocus
              disabled={pending}
              minHeight="6rem"
            >
              <Chip
                label={tr("Agent")}
                value={effectiveAgentId}
                onChange={setAgentId}
                options={startable.map((a) => ({
                  value: a.id,
                  label: a.name,
                  icon: <AgentAvatar agent={a} size={16} />,
                }))}
              />
              {setup.row}
            </ChatField>
            {setup.problem ? (
              <p
                id={ids.error}
                role="alert"
                className="mt-2 px-1 text-[13px] text-destructive"
              >
                {setup.problem}
              </p>
            ) : (
              setup.notice && (
                <p className="mt-2 px-1 text-xs text-muted-foreground">
                  {setup.notice}
                </p>
              )
            )}
          </Place>
        ) : (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed px-3 py-2 text-[13px] text-muted-foreground">
            <span>{tr("No agent you can start.")}</span>
            <Button
              size="sm"
              variant="outline"
              render={
                <Link
                  href={
                    workItemId
                      ? factoryPaths.newAgentFor(organization.slug, workItemId)
                      : factoryPaths.newAgent(organization.slug)
                  }
                  onClick={onClose}
                />
              }
            >
              {tr("Add an agent")}
            </Button>
          </div>
        )}
        {/* A long repository name truncates; it never pushes the base
            branch past the dialog's edge. */}
        {!hosted && (
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
            <div className="min-w-0 space-y-1.5">
              <label
                htmlFor={ids.repository}
                className="text-[13px] font-medium"
              >
                {tr("Repository")}
              </label>
              {repositories.length ? (
                <DropdownSelect
                  id={ids.repository}
                  value={choice}
                  onValueChange={setRepository}
                  size="lg"
                  className="w-full"
                >
                  <DropdownSelectOption
                    value={DEFAULT}
                    label={
                      choices.fallback
                        ? tr("Project default ({repository})", {
                            repository: choices.fallback.fullName,
                          })
                        : tr("None")
                    }
                  >
                    <span className="truncate">
                      {choices.fallback
                        ? tr("Project default ({repository})", {
                            repository: choices.fallback.fullName,
                          })
                        : tr("None")}
                    </span>
                  </DropdownSelectOption>
                  {choices.repositories.map((r) => (
                    <DropdownSelectOption
                      key={r.id}
                      value={r.id}
                      label={r.fullName}
                    >
                      <span className="truncate font-mono text-[12.5px]">
                        {r.fullName}
                      </span>
                      {r.visibility !== "public" && (
                        <span className="ml-auto pl-3 text-xs text-muted-foreground">
                          {r.visibility === "private"
                            ? tr("Private")
                            : tr("Internal")}
                        </span>
                      )}
                    </DropdownSelectOption>
                  ))}
                  <DropdownSelectOption
                    value={OTHER}
                    label={tr("Another address…")}
                  >
                    {tr("Another address…")}
                  </DropdownSelectOption>
                </DropdownSelect>
              ) : null}
              {choice === OTHER && (
                <Input
                  id={
                    repositories.length
                      ? `${ids.repository}-url`
                      : ids.repository
                  }
                  aria-label={
                    repositories.length ? tr("Repository address") : undefined
                  }
                  value={repositoryUrl}
                  onChange={(event) => setRepositoryUrl(event.target.value)}
                  placeholder={tr("e.g. https://github.com/acme/payments.git")}
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
              {noRepository && (
                <p
                  data-no-repository
                  className="flex items-start gap-1.5 text-xs font-medium text-[color-mix(in_oklab,var(--warning)_70%,var(--foreground))]"
                >
                  <TriangleAlert
                    aria-hidden
                    className="mt-px size-3.5 shrink-0"
                  />
                  {tr(
                    "The machine needs a repository to start. Choose one or enter its address, or the session may stay in the queue.",
                  )}
                </p>
              )}
            </div>
            <div className="min-w-0 space-y-1.5">
              <label htmlFor={ids.base} className="text-[13px] font-medium">
                {tr("Base branch")}
              </label>
              <Input
                id={ids.base}
                value={baseBranch}
                onChange={(event) => setBaseBranch(event.target.value)}
                placeholder={tr("Default")}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          </div>
        )}
        {error && (
          <p
            id={setup.problem ? undefined : ids.error}
            role="alert"
            className="text-[13px] text-destructive"
          >
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

const MAX_RESULTS = 30;

// The item as the task, with what the agent reads of it.
function ItemTask({ item, agentName }: { item: WorkItem; agentName: string }) {
  const key = useItemKey()(item.id);
  return (
    <section aria-label={tr("Task")} className="space-y-2">
      <p className="flex items-baseline gap-2 text-[14px] leading-6 font-medium">
        <span className="shrink-0 font-mono text-xs font-normal text-muted-foreground">
          {key}
        </span>
        <span className="min-w-0 wrap-anywhere">{item.title}</span>
      </p>
      <WorksFrom item={item} agentName={agentName} />
    </section>
  );
}

// What the agent will work from, said before it starts: the item it reads
// with Lictory's tools (its approved specification, or the text as it is
// now), and whether agents would take it by themselves. The readiness
// policy governs what agents claim on their own; a person may still start
// one on any item, knowing what it reads.
function WorksFrom({ item, agentName }: { item: WorkItem; agentName: string }) {
  const { projects, directory, organization } = useWorkspace();
  const verdict = useClaimability()(item);
  const project =
    projects.find((p) => p.id === item.projectId) ??
    directory.projects.find((p) => p.id === item.projectId);
  const key = project ? `${project.key}-${item.number}` : tr("the item");
  const state = organization.parts.work ? item.refinementState : null;
  const revision = item.revisionNumber;
  const source =
    state === null
      ? tr("{agent} works from {key} as written.", { agent: agentName, key })
      : state === "ready"
        ? tr(
            "{agent} works from the approved specification of {key} (revision {revision}).",
            { agent: agentName, key, revision },
          )
        : tr(
            "{agent} works from revision {revision} of {key}, still {state}.",
            {
              agent: agentName,
              revision,
              key,
              state: tr(refinementMeta[state].label).toLowerCase(),
            },
          );
  const own = claimabilityNotice(verdict);
  return (
    <div
      data-works-from
      className="space-y-1.5 rounded-lg bg-muted/50 px-3 py-2.5 text-[13px] leading-5"
    >
      <p className="flex items-start gap-2">
        <FileText
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <span>{source}</span>
      </p>
      {own && (
        <p className="flex items-start gap-2 text-muted-foreground">
          <CircleDashed aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{own}</span>
        </p>
      )}
    </div>
  );
}

// A work item of the workspace, found by key or title.
function WorkItemPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const { items, projects } = useWorkspace();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [field, setField] = useState<HTMLDivElement | null>(null);
  const labelId = useId();
  const keyOf = useMemo(() => {
    const keys = new Map(projects.map((p) => [p.id, p.key]));
    return (item: (typeof items)[number]) =>
      `${keys.get(item.projectId) ?? "?"}-${item.number}`;
  }, [projects]);
  const chosen = items.find((i) => i.id === value);
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items
      .filter((i) => !i.archivedAt)
      .filter(
        (i) =>
          !needle ||
          keyOf(i).toLowerCase().includes(needle) ||
          i.title.toLowerCase().includes(needle),
      )
      .slice(0, MAX_RESULTS);
  }, [items, query, keyOf]);
  return (
    <div className="space-y-1.5">
      <span id={labelId} className="text-[13px] font-medium">
        {rich("Work item <span>(optional)</span>", {
          span: (text) => (
            <span className="font-normal text-muted-foreground">{text}</span>
          ),
        })}
      </span>
      <Combobox<string>
        container={popupContainer()}
        value={value}
        onValueChange={(next) => onChange(next)}
        query={open ? query : chosen ? `${keyOf(chosen)} ${chosen.title}` : ""}
        onQueryChange={(next, details) => {
          if (details.reason === "input-change") setQuery(next);
          if (details.reason === "input-change" && !next) onChange(null);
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
            aria-labelledby={labelId}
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
            {tr("No work items match.")}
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
    </div>
  );
}
