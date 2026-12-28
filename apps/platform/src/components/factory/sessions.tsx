import { useMemo, useState } from "react";
import { Bot } from "lucide-react";
import type { SessionStatus } from "@lictory/core/factory/entities";
import { Button } from "@lictory/ui/button";
import { LoadingState } from "@lictory/ui/spinner";
import { Segmented, SegmentedItem } from "@lictory/ui/segmented";
import {
  DropdownSelect,
  DropdownSelectOption,
} from "@lictory/ui/dropdown-select";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { Panel } from "@lictory/platform/components/shell/panel";
import {
  AgentsPage,
  SessionRow,
} from "@lictory/platform/components/factory/parts";
import { useFactory } from "@lictory/platform/components/factory/store";
import { readChoice, useListParams } from "@lictory/platform/lib/list-params";
import { msg, tr, trc, type Message } from "@lictory/core/i18n/text";

// Everything the agents worked on (the most recent sessions), newest started
// first, narrowed by where it stands, by agent and by who started it: the
// place to find yesterday's run or one that failed. Home shows what needs
// attention now.

const filterValues = [
  "all",
  "active",
  "failed",
  "completed",
  "canceled",
] as const;
type Filter = (typeof filterValues)[number];

const filters: { value: Filter; label: Message; statuses: SessionStatus[] }[] =
  [
    { value: "all", label: msg("All", "sessions"), statuses: [] },
    {
      value: "active",
      label: msg("Active", "sessions"),
      statuses: ["queued", "assigned", "running", "waiting"],
    },
    { value: "failed", label: msg("Failed", "sessions"), statuses: ["failed"] },
    {
      value: "completed",
      label: msg("Completed", "sessions"),
      statuses: ["completed"],
    },
    {
      value: "canceled",
      label: msg("Canceled", "sessions"),
      statuses: ["canceled"],
    },
  ];

const PAGE = 50;

const ANY = "any";
// A policy's or a responsibility's sessions have no person who asked; they
// are filtered as such.
const POLICY = "policy";
const RESPONSIBILITY = "responsibility";

export function FactorySessions() {
  const { userId, memberName } = useWorkspace();
  const { sessions, agentById, complete } = useFactory();
  // The filters live in the URL, so Back from a session returns to them.
  const [params, setParams] = useListParams();
  const filter = readChoice(params, "status", filterValues);
  const [shown, setShown] = useState(PAGE);
  const setFilter = (next: Filter) =>
    setParams({ status: next === "all" ? undefined : next });
  const setAgentId = (next: string) =>
    setParams({ agent: next === ANY ? undefined : next });
  const setStarterId = (next: string) =>
    setParams({ starter: next === ANY ? undefined : next });
  // Only agents and people that appear in the sessions kept in view.
  const agentChoices = useMemo(
    () =>
      [...new Set(sessions.map((s) => s.agentId))]
        .flatMap((id) => agentById.get(id) ?? [])
        .map(({ id, name }) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [sessions, agentById],
  );
  const starterChoices = useMemo(() => {
    const ids = new Set<string>();
    let policy = false;
    let responsibility = false;
    for (const s of sessions)
      if (s.startedByPolicy) policy = true;
      else if (s.startedByResponsibility) responsibility = true;
      else if (s.requestedById) ids.add(s.requestedById);
    const people = [...ids]
      .map((id) => ({ id, name: memberName(id) }))
      .sort(
        (a, b) =>
          Number(b.id === userId) - Number(a.id === userId) ||
          a.name.localeCompare(b.name),
      )
      .map(({ id, name }) => ({
        id,
        label:
          id === userId
            ? tr("Started by You")
            : tr("Started by {name}", { name }),
      }));
    return [
      ...people,
      ...(policy ? [{ id: POLICY, label: tr("An autonomy policy") }] : []),
      ...(responsibility
        ? [{ id: RESPONSIBILITY, label: tr("A responsibility") }]
        : []),
    ];
  }, [sessions, userId, memberName]);
  // An id that names no choice reads as unset.
  const agentParam = params.get("agent");
  const agentId = agentChoices.some((a) => a.id === agentParam)
    ? agentParam!
    : ANY;
  const starterParam = params.get("starter");
  const starterId = starterChoices.some((p) => p.id === starterParam)
    ? starterParam!
    : ANY;
  const listed = useMemo(() => {
    const statuses = filters.find((f) => f.value === filter)?.statuses ?? [];
    return sessions
      .filter(
        (s) =>
          (!statuses.length || statuses.includes(s.status)) &&
          (agentId === ANY || s.agentId === agentId) &&
          (starterId === ANY ||
            (starterId === POLICY
              ? !!s.startedByPolicy
              : starterId === RESPONSIBILITY
                ? !!s.startedByResponsibility
                : !s.startedByPolicy &&
                  !s.startedByResponsibility &&
                  s.requestedById === starterId)),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [sessions, filter, agentId, starterId]);
  const narrowed = agentId !== ANY || starterId !== ANY;
  const label = trc(
    "sessions",
    (filters.find((f) => f.value === filter) ?? filters[0]!).label,
  );
  return (
    <AgentsPage>
      <div className="flex flex-wrap items-center gap-2">
        <div className="-mx-1 max-w-full overflow-x-auto px-1 pb-0.5">
          <Segmented
            value={filter}
            onValueChange={(next) => {
              setFilter(next);
              setShown(PAGE);
            }}
            aria-label={tr("Show")}
          >
            {filters.map((f) => (
              <SegmentedItem key={f.value} value={f.value}>
                {trc("sessions", f.label)}
              </SegmentedItem>
            ))}
          </Segmented>
        </div>
        <DropdownSelect
          aria-label={tr("Agent")}
          size="sm"
          value={agentId}
          onValueChange={(next) => {
            setAgentId(next);
            setShown(PAGE);
          }}
        >
          <DropdownSelectOption value={ANY}>
            {tr("Every agent")}
          </DropdownSelectOption>
          {agentChoices.map((a) => (
            <DropdownSelectOption key={a.id} value={a.id}>
              {a.name}
            </DropdownSelectOption>
          ))}
        </DropdownSelect>
        <DropdownSelect
          aria-label={tr("Started by")}
          size="sm"
          value={starterId}
          onValueChange={(next) => {
            setStarterId(next);
            setShown(PAGE);
          }}
        >
          <DropdownSelectOption value={ANY}>
            {tr("Started by anyone")}
          </DropdownSelectOption>
          {starterChoices.map((p) => (
            <DropdownSelectOption key={p.id} value={p.id}>
              {p.label}
            </DropdownSelectOption>
          ))}
        </DropdownSelect>
        {narrowed && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setParams({ agent: undefined, starter: undefined });
              setShown(PAGE);
            }}
          >
            {tr("Clear")}
          </Button>
        )}
      </div>
      {!complete && !sessions.length ? (
        <LoadingState label={tr("Loading activity")} />
      ) : (
        <Panel
          title={filter === "all" ? tr("Activity") : label}
          icon={<Bot />}
          count={listed.length}
          empty={
            narrowed || filter !== "all"
              ? tr("Nothing matches")
              : tr("Nothing yet. What agents work on shows here.")
          }
        >
          {listed.slice(0, shown).map((session) => (
            <SessionRow
              key={session.id}
              session={session}
              agent={agentById.get(session.agentId)}
              log
            />
          ))}
        </Panel>
      )}
      {listed.length > shown && (
        <div className="flex justify-center">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setShown((n) => n + PAGE)}
          >
            {tr("Show {count} more", {
              count: Math.min(PAGE, listed.length - shown),
            })}
          </Button>
        </div>
      )}
    </AgentsPage>
  );
}
