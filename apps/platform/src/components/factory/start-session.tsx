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
import { Textarea } from "@ui-sdk/react/textarea";
import { callCapability } from "@lictory/core/capabilities/client";
import type { SessionEntity } from "@lictory/core/factory/entities";
import type { WorkItem } from "@lictory/core/contracts/protocol";
import { identifier, refinementMeta } from "@lictory/core/lib/work-items";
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
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { harnessLabel } from "@lictory/platform/components/factory/labels";
import { WORKS_IN_LICTORY } from "@lictory/platform/components/factory/agent-workplace";
import { factoryPaths } from "@lictory/platform/components/factory/paths";
import { useFactory } from "@lictory/platform/components/factory/store";
import { useCodeHosts } from "@lictory/platform/components/code/store";
import { useClaimability } from "@lictory/platform/components/claims/claims";
import {
  claimabilityNotice,
  defaultWorkItemPrompt,
  repositoryChoices,
  startableAgents,
} from "@lictory/platform/components/factory/start-session-defaults";

export { startableAgents };

// Start an agent session: which agent, what to do, and optionally the work
// item and the repository (one linked to the item's project, picked by
// name, or any address). The server checks who may start it.

const DEFAULT = "default";
const OTHER = "other";

export function StartSessionDialog({
  onClose,
  agentId: initialAgent,
  workItemId: initialItem,
  prompt: initialPrompt,
}: {
  onClose: () => void;
  agentId?: string;
  workItemId?: string;
  // Starting again what an earlier session was asked.
  prompt?: string;
}) {
  const { organization, userId, items, projects, directory } = useWorkspace();
  const { agents } = useFactory();
  const router = useRouter();
  const startable = startableAgents(agents, userId);
  const [agentId, setAgentId] = useState(
    initialAgent ?? startable[0]?.id ?? "",
  );
  // null until the person edits it (or starts from an earlier prompt), so
  // opening for a work item prefills the task and stays ready to start.
  const [draftPrompt, setDraftPrompt] = useState<string | null>(
    initialPrompt ?? null,
  );
  const [workItemId, setWorkItemId] = useState<string | null>(
    initialItem ?? null,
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
    prompt: useId(),
    repository: useId(),
    base: useId(),
    agent: useId(),
  };

  const item = workItemId ? items.find((i) => i.id === workItemId) : undefined;
  const itemProject = item
    ? (projects.find((p) => p.id === item.projectId) ??
      directory.projects.find((p) => p.id === item.projectId))
    : undefined;
  const autoPrompt = item
    ? defaultWorkItemPrompt(
        itemProject ? identifier(itemProject, item.number) : undefined,
        item.title,
      )
    : "";
  const prompt = draftPrompt ?? autoPrompt;
  const effectiveAgentId = agentId || startable[0]?.id || "";
  const choices = useMemo(
    () => repositoryChoices(repositories, item?.projectId ?? null),
    [repositories, item?.projectId],
  );
  // A repository that does not serve the item's project falls back.
  const picked = repository ?? choices.only?.id ?? DEFAULT;
  const choice =
    picked === OTHER || choices.repositories.some((r) => r.id === picked)
      ? picked
      : DEFAULT;
  const chosenUrl =
    choice === OTHER
      ? repositoryUrl.trim()
      : (choices.repositories.find((r) => r.id === choice)?.webUrl ?? "");

  // Nothing to clone: no linked repository chosen, no project default
  // and no address.
  const chosen = startable.find((a) => a.id === effectiveAgentId);
  // A hosted agent works in Lictory itself: it has no repository.
  const hosted = chosen?.kind === "hosted";
  const noRepository =
    !chosenUrl &&
    (choice === OTHER || !repositories.length || !choices.fallback);
  const submit = async () => {
    if (pending || !effectiveAgentId || !prompt.trim()) return;
    setPending(true);
    setError(null);
    try {
      const { session } = await callCapability<{ session: SessionEntity }>(
        "startAgentSession",
        {
          organizationId: organization.id,
          agentId: effectiveAgentId,
          prompt,
          workItemId,
          repositoryUrl: hosted ? null : chosenUrl || null,
          baseBranch: hosted ? null : baseBranch.trim() || null,
          mutationId,
        },
      );
      onClose();
      router.push(factoryPaths.session(organization.slug, session.id));
    } catch (e) {
      setError((e as Error).message);
      setPending(false);
    }
  };

  return (
    <Dialog
      title="Start an agent session"
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={pending || !effectiveAgentId || !prompt.trim()}
          >
            {pending ? "Starting…" : "Start session"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor={ids.agent} className="text-[13px] font-medium">
            Agent
          </label>
          {startable.length ? (
            <DropdownSelect
              id={ids.agent}
              value={effectiveAgentId}
              onValueChange={setAgentId}
              size="lg"
              className="w-full"
            >
              {startable.map((agent) => (
                <DropdownSelectOption
                  key={agent.id}
                  value={agent.id}
                  label={agent.name}
                >
                  <span className="truncate">
                    {agent.avatar ? `${agent.avatar} ` : ""}
                    {agent.name}
                  </span>
                  <span className="ml-auto pl-3 text-xs text-muted-foreground">
                    {agent.kind === "hosted"
                      ? WORKS_IN_LICTORY
                      : harnessLabel(agent.harness)}
                  </span>
                </DropdownSelectOption>
              ))}
            </DropdownSelect>
          ) : (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed px-3 py-2 text-[13px] text-muted-foreground">
              <span>No agent you can start.</span>
              <Button
                size="sm"
                variant="outline"
                render={
                  <Link
                    href={`${factoryPaths.agents(organization.slug)}?new=1`}
                    onClick={onClose}
                  />
                }
              >
                New agent
              </Button>
            </div>
          )}
        </div>
        <div className="space-y-1.5">
          <label htmlFor={ids.prompt} className="text-[13px] font-medium">
            What should it do?
          </label>
          <Textarea
            id={ids.prompt}
            data-autofocus
            value={prompt}
            onChange={(event) => setDraftPrompt(event.target.value)}
            rows={5}
            maxLength={20_000}
            placeholder="e.g. Implement the refund endpoint described in PAY-142, with tests."
            className={cn(
              inputClass,
              "h-auto min-h-28 resize-y py-2.5 text-[14px] leading-6",
            )}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void submit();
              }
            }}
          />
        </div>
        <WorkItemPicker value={workItemId} onChange={setWorkItemId} />
        {item && (
          <WorksFrom item={item} agentName={chosen?.name ?? "The agent"} />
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
                Repository{" "}
                <span className="font-normal text-muted-foreground">
                  (optional)
                </span>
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
                        ? `Project default (${choices.fallback.fullName})`
                        : "None"
                    }
                  >
                    <span className="truncate">
                      {choices.fallback
                        ? `Project default (${choices.fallback.fullName})`
                        : "None"}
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
                          {r.visibility === "private" ? "Private" : "Internal"}
                        </span>
                      )}
                    </DropdownSelectOption>
                  ))}
                  <DropdownSelectOption value={OTHER} label="Another address…">
                    Another address…
                  </DropdownSelectOption>
                </DropdownSelect>
              ) : null}
              {(!repositories.length || choice === OTHER) && (
                <Input
                  id={
                    repositories.length
                      ? `${ids.repository}-url`
                      : ids.repository
                  }
                  aria-label={
                    repositories.length ? "Repository address" : undefined
                  }
                  value={repositoryUrl}
                  onChange={(event) => setRepositoryUrl(event.target.value)}
                  placeholder="e.g. https://github.com/acme/payments.git"
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
              {noRepository && (
                // Said before it starts: the work of a session with no
                // repository is discarded with its scratch workspace.
                <p
                  data-no-repository
                  className="flex items-start gap-1.5 text-xs font-medium text-[color-mix(in_oklab,var(--warning)_70%,var(--foreground))]"
                >
                  <TriangleAlert
                    aria-hidden
                    className="mt-px size-3.5 shrink-0"
                  />
                  No repository: changed files are discarded when the session
                  ends.
                </p>
              )}
            </div>
            <div className="min-w-0 space-y-1.5">
              <label htmlFor={ids.base} className="text-[13px] font-medium">
                Base branch
              </label>
              <Input
                id={ids.base}
                value={baseBranch}
                onChange={(event) => setBaseBranch(event.target.value)}
                placeholder="Default"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
          </div>
        )}
        {error && (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

const MAX_RESULTS = 30;

// A work item of the workspace, found by key or title.
// What the agent will work from, said before it starts: the item it reads
// with Lictory's tools (its approved specification, or the text as it is
// now), and whether agents would take it by themselves. The readiness
// policy governs what agents claim on their own; a person may still start
// one on any item, knowing what it reads.
function WorksFrom({ item, agentName }: { item: WorkItem; agentName: string }) {
  const { projects, directory } = useWorkspace();
  const verdict = useClaimability()(item);
  const project =
    projects.find((p) => p.id === item.projectId) ??
    directory.projects.find((p) => p.id === item.projectId);
  const key = project ? `${project.key}-${item.number}` : "the item";
  const state = item.refinementState;
  const source =
    state === null
      ? `${key} as written`
      : state === "ready"
        ? `the approved specification of ${key} (revision ${item.revisionNumber})`
        : `revision ${item.revisionNumber} of ${key}, still ${refinementMeta[state].label.toLowerCase()}`;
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
        <span>
          {agentName} works from {source}.
        </span>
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
        Work item{" "}
        <span className="font-normal text-muted-foreground">(optional)</span>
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
            placeholder="Search by key or title…"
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
            No work items match.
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
