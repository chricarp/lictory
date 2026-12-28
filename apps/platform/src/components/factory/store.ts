import { responsibilityEventMeta } from "@lictory/core/contracts/responsibilities";
import { useMemo } from "react";
import { useQuery } from "@rocicorp/zero/react";
import { queries } from "@lictory/zero/queries";
import { withScopes, type ScopedRow } from "@lictory/core/contracts/scopes";
import type {
  AgentEntity,
  ResponsibilityEntity,
  RunnerEntity,
  SessionEntity,
  SessionEventRow,
  SessionMemberEntity,
} from "@lictory/core/factory/entities";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { waitsOnMe } from "@lictory/platform/components/factory/overview-blocks";

// The Factory as the browser sees it: synchronized `factory_entity` rows
// (agents, runners, a window of recent sessions) and one session's event
// log, live through Zero. Nothing here polls.

type Row = { readonly type: string; readonly data: unknown };

// Recent sessions kept synchronized for the overview and lists.
const SESSION_WINDOW = 200;

export function useFactoryDirectory() {
  const { organization } = useWorkspace();
  const { work, factory } = organization.parts;
  const [rows, result] = useQuery(
    queries.factory({ organizationId: organization.id }),
  );
  return useMemo(() => {
    const agents: AgentEntity[] = [];
    const runners: RunnerEntity[] = [];
    const responsibilities: ResponsibilityEntity[] = [];
    for (const row of (factory ? rows : []) as readonly (Row & ScopedRow)[])
      if (row.type === "agent") {
        const agent = withScopes<AgentEntity>(row);
        if (work || (agent.kind !== "hosted" && agent.kind !== "intelligence"))
          agents.push(agent);
      } else if (row.type === "runner") {
        const runner = row.data as RunnerEntity;
        // One without a report ran the program before machines and never
        // comes back.
        if (runner.hosted ? work : runner.machine) runners.push(runner);
      } else if (row.type === "responsibility") {
        const task = row.data as ResponsibilityEntity;
        if (
          work ||
          task.trigger.kind !== "event" ||
          responsibilityEventMeta[task.trigger.event].part !== "work"
        )
          responsibilities.push(task);
      }
    responsibilities.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    agents.sort((a, b) => a.name.localeCompare(b.name));
    runners.sort((a, b) => a.name.localeCompare(b.name));
    return {
      agents,
      agentById: new Map(agents.map((a) => [a.id, a])),
      runners,
      runnerById: new Map(runners.map((r) => [r.id, r])),
      // Agents' standing tasks, oldest first (archived ones included).
      responsibilities,
      complete: result.type === "complete",
    };
  }, [rows, result.type, work, factory]);
}

export function useFactory() {
  const { organization } = useWorkspace();
  const directory = useFactoryDirectory();
  const [sessionRows, sessionsResult] = useQuery(
    queries.factorySessions({
      organizationId: organization.id,
      limit: SESSION_WINDOW,
    }),
  );
  return useMemo(() => {
    const sessions = (sessionRows as readonly Row[]).map(
      (row) => row.data as SessionEntity,
    );
    return {
      ...directory,
      sessions,
      complete: directory.complete && sessionsResult.type === "complete",
    };
  }, [directory, sessionRows, sessionsResult.type]);
}

export function useSession(sessionId: string, enabled = true) {
  const { organization } = useWorkspace();
  const [row, result] = useQuery(
    queries.factorySession({ organizationId: organization.id, sessionId }),
    { enabled },
  );
  return {
    session: (row as Row | undefined)?.data as SessionEntity | undefined,
    complete: result.type === "complete",
  };
}

// Every session that worked on a work item, or reviewed it.
export function useWorkItemSessions(workItemId: string, enabled = true) {
  const { organization } = useWorkspace();
  const [rows, result] = useQuery(
    queries.workItemSessions({
      organizationId: organization.id,
      workItemIds: [workItemId],
    }),
    { enabled },
  );
  return useMemo(
    () => ({
      sessions: ((rows ?? []) as readonly Row[]).map(
        (row) => row.data as SessionEntity,
      ),
      complete: !enabled || result.type === "complete",
    }),
    [rows, result.type, enabled],
  );
}

// The latest `limit` events of a session, oldest first.
export function useSessionEvents(
  sessionId: string,
  limit: number,
  memberId?: string,
) {
  const { organization } = useWorkspace();
  const [rows, result] = useQuery(
    queries.factorySessionEvents({
      organizationId: organization.id,
      sessionId,
      ...(memberId && { memberId }),
      limit,
    }),
  );
  const events = useMemo(
    () => [...((rows ?? []) as readonly SessionEventRow[])].reverse(),
    [rows],
  );
  return { events, complete: result.type === "complete" };
}

// Sessions waiting on me, for a decision or for my next message (see
// `waitsOnMe`): the Factory's badge and "Needs you", and the agents in
// "Waiting on you".
export function waitingOnMe(
  sessions: readonly SessionEntity[],
  agentById: ReadonlyMap<string, AgentEntity>,
  userId: string,
) {
  return sessions.filter((s) => waitsOnMe(s, agentById, userId));
}

export function useMembers(sessionId: string, enabled = true) {
  const { organization } = useWorkspace();
  const [rows, result] = useQuery(
    queries.factorySessionMembers({
      organizationId: organization.id,
      sessionId,
    }),
    { enabled },
  );
  const members = useMemo(
    () =>
      ((rows ?? []) as readonly Row[]).map(
        (row) => row.data as SessionMemberEntity,
      ),
    [rows],
  );
  return { members, complete: result.type === "complete" };
}

// Older tasks can fall outside the recent sessions window. Nested tasks
// may share the root item as a parent when the lead is itself a subtask.
export function useAgentTasks(
  lead: SessionEntity,
  recent: readonly SessionEntity[],
) {
  const { organization, items } = useWorkspace();
  const rootId = lead.rootSessionId ?? lead.id;
  const count = lead.taskCount ?? 0;
  const current = count
    ? recent.filter((s) => s.startedBySessionId === lead.id)
    : [];
  const missing = current.length < count;
  const { session: root } = useSession(rootId, missing && rootId !== lead.id);
  const itemIds = missing
    ? items
        .filter(
          (i) =>
            i.parentId &&
            (i.parentId === lead.workItemId ||
              i.parentId === root?.workItemId) &&
            !current.some((s) => s.workItemId === i.id),
        )
        .slice(0, 100)
        .map((i) => i.id)
    : [];
  const [rows] = useQuery(
    queries.workItemSessions({
      organizationId: organization.id,
      workItemIds: itemIds,
    }),
    { enabled: !!itemIds.length },
  );
  const tasks = new Map(current.map((s) => [s.id, s]));
  for (const row of (rows ?? []) as readonly Row[]) {
    const s = row.data as SessionEntity;
    if (s.startedBySessionId === lead.id) tasks.set(s.id, s);
  }
  return [...tasks.values()].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
}
