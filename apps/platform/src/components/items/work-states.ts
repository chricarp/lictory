import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@rocicorp/zero/react";
import { queries } from "@lictory/zero/queries";
import type {
  CodePullRequestEntity,
  CodeWriteEntity,
} from "@lictory/core/code/entities";
import {
  waitsForRunner,
  type AgentEntity,
  type SessionEntity,
} from "@lictory/core/factory/entities";
import type { WorkItem, WorkItemType } from "@lictory/core/contracts/protocol";
import {
  categoryOf,
  isClosedCategory,
  isTopLevel,
  refinementMeta,
  typeOf,
} from "@lictory/core/lib/work-items";
import {
  useAutonomy,
  useLiveClaims,
} from "@lictory/platform/components/claims/claims";
import { sendBackRefusal } from "@lictory/platform/components/code/send-back";
import {
  codeEntities,
  useCodeWrites,
  useOpenPullRequestsByItem,
} from "@lictory/platform/components/code/store";
import {
  conversationsOf,
  inConversation,
  type Conversation,
} from "@lictory/platform/components/factory/conversation";
import { useDecider } from "@lictory/platform/components/factory/parts";
import { startableAgents } from "@lictory/platform/components/factory/start-session-defaults";
import { useFactory } from "@lictory/platform/components/factory/store";
import {
  isActive,
  workState,
  type WorkState,
  type WorkTurn,
} from "@lictory/platform/components/items/work-state";
import { canDecide } from "@lictory/platform/components/shell/approval-request";
import { useWorkspace } from "@lictory/platform/components/workspace/provider";
import { tr } from "@lictory/core/i18n/text";

// Where a piece of work stands, from the synchronized facts: for its page's
// header, and for every row of a list and card of a board at once.

type Subject = {
  item: WorkItem;
  type: WorkItemType;
  canChange: boolean;
  readOnly: boolean;
  conversations: Conversation[];
  // The one to act on first.
  changes: readonly CodePullRequestEntity[];
  writes: readonly CodeWriteEntity[];
  // The specification above it where its questions are discussed.
  questionOn: string | null;
};

export function useWorkStateOf(projectId: string) {
  const { userId, delivery, organization, directory } = useWorkspace();
  const { agents, agentById, runners } = useFactory();
  const claims = useLiveClaims();
  const { policy } = useAutonomy(projectId);
  const decider = useDecider();
  return useCallback(
    ({
      item,
      type,
      canChange,
      readOnly,
      conversations,
      changes,
      writes,
      questionOn,
    }: Subject) => {
      const claim = claims.get(item.id);
      // What needs a person first, then what works, then the newest.
      const conversation =
        conversations.find((c) =>
          [...c.sessions, ...c.reviews].some(
            (s) => s.status === "waiting" && !s.waitingForTasks,
          ),
        ) ??
        conversations.find((c) => isActive(c.latest)) ??
        conversations[0];
      const change =
        changes.find(
          (c) =>
            c.state === "open" &&
            conversation &&
            inConversation(conversation, c.agentSessionId),
        ) ?? changes[0];
      const agentOf = (session: Pick<SessionEntity, "agentId">) =>
        agentById.get(session.agentId);
      const mine = (session: SessionEntity) =>
        canDecide(session, agentOf(session), userId);
      const startable = startableAgents(agents, userId, {
        directory,
        projectId: item.projectId,
      });
      const pending = writes.filter((w) => w.status !== "failed");
      const agentWrote = Boolean(change?.agentSessionId ?? change?.agentId);
      const refining =
        organization.parts.work &&
        type.hasSpecification &&
        item.committedRevisionId === null;
      const state = workState({
        archived: Boolean(item.archivedAt),
        status: {
          name: delivery.statuses.get(item.statusId)?.name ?? "",
          category: categoryOf(delivery, item),
        },
        specification:
          refining && item.refinementState
            ? {
                label:
                  item.refinementState === "ready"
                    ? tr("Specification ready")
                    : tr(refinementMeta[item.refinementState].label),
                tone: "neutral",
              }
            : null,
        agreed:
          organization.parts.work &&
          item.committedRevisionId !== null &&
          type.hasSpecification,
        conversation,
        change,
        heldBy: claim && !claim.agentSessionId ? claim.agentName : null,
        question:
          organization.parts.work && claim?.waitingThreadIds.length
            ? { from: claim.agentName, on: questionOn }
            : null,
        agentName: (session) => agentOf(session)?.name ?? tr("The agent"),
        mine,
        decider: (session) => decider(session, agentOf(session)),
        noMachine: (session) =>
          waitsForRunner(session, agentOf(session), runners),
        merging: pending.some(
          (w) => w.kind === "merge" && w.pullRequestId === change?.id,
        ),
        opening: pending.some((w) => w.kind === "open_pull_request"),
        autopilot: policy.level === "autopilot" && agentWrote,
        canReview: canChange,
        canSendBack:
          canChange &&
          agentWrote &&
          !sendBackRefusal({
            sessions:
              conversations.find((c) =>
                inConversation(c, change?.agentSessionId ?? null),
              )?.sessions ?? [],
            agentName: "",
            mine,
            decider: () => "",
            canStart: startable.some((a) => a.id === change?.agentId),
          }),
        canStart: !readOnly && !isTopLevel(type),
      });
      // The agent the state speaks of.
      const speaks = [
        ...(conversation?.sessions ?? []),
        ...(conversation?.reviews ?? []),
      ].find((s) => s.id === state.sessionId);
      const agent = agentById.get(
        speaks?.agentId ??
          change?.agentId ??
          conversation?.latest.agentId ??
          claim?.agentId ??
          "",
      );
      return { state, conversation, agent };
    },
    [
      userId,
      delivery,
      organization.parts.work,
      agents,
      agentById,
      runners,
      claims,
      policy.level,
      decider,
      directory,
    ],
  );
}

// What a row or card says about the work an agent does on it.
export type RowWork = Pick<WorkState, "label" | "tone"> & {
  agent: AgentEntity | undefined;
  crew?: SessionEntity;
};

// One object per distinct line, so memoized rows skip what did not change.
const lines = new WeakMap<object, Map<string, RowWork>>();
const unknownAgent = {};
function line(
  { label, tone }: WorkState,
  agent?: AgentEntity,
  crew?: SessionEntity,
) {
  const by = crew ?? agent ?? unknownAgent;
  let known = lines.get(by);
  if (!known) lines.set(by, (known = new Map<string, RowWork>()));
  const key = `${tone} ${label}`;
  let row = known.get(key);
  if (!row || row.agent !== agent)
    known.set(key, (row = { label, tone, agent, crew }));
  return row;
}

const LIMIT = 100;
const noItems: readonly WorkItem[] = [];

// The state of every item of a list, from the recent sessions and the open
// pull requests the browser already keeps. At most two more queries, for the
// whole list, fetch what those leave out: finished pull requests of recent
// sessions, and the sessions of work begun long ago.
export function useWorkStates(
  projectId: string | undefined,
  all: readonly WorkItem[],
  canChange: boolean,
) {
  const { organization, delivery } = useWorkspace();
  const enabled = organization.parts.factory && !!projectId;
  const items = enabled ? all : noItems;
  const { sessions: recent, complete } = useFactory();
  const claims = useLiveClaims();
  const open = useOpenPullRequestsByItem();
  const writes = useCodeWrites();
  const stateOf = useWorkStateOf(projectId ?? "");

  const wanted = useMemo(() => {
    const listed = new Set(items.map((i) => i.id));
    const inList = recent.filter(
      (s) => s.workItemId && listed.has(s.workItemId),
    );
    const worked = new Set(inList.map((s) => s.workItemId));
    const openIds = new Set([...open.values()].flat().map((pr) => pr.id));
    return {
      pullRequests: [
        ...new Set(
          inList.flatMap((s) =>
            s.pullRequestId && !openIds.has(s.pullRequestId)
              ? [s.pullRequestId]
              : [],
          ),
        ),
      ]
        .slice(0, LIMIT)
        .sort(),
      workItems: items
        .filter(
          (i) => !worked.has(i.id) && categoryOf(delivery, i) === "started",
        )
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, LIMIT)
        .map((i) => i.id)
        .sort(),
    };
  }, [items, recent, open, delivery]);
  const [finished, finishedResult] = useQuery(
    queries.codePullRequests({
      organizationId: organization.id,
      pullRequestIds: wanted.pullRequests,
    }),
    { enabled: wanted.pullRequests.length > 0, ttl: "5m" },
  );
  const [older, olderResult] = useQuery(
    queries.workItemSessions({
      organizationId: organization.id,
      workItemIds: wanted.workItems,
    }),
    { enabled: complete && wanted.workItems.length > 0, ttl: "5m" },
  );
  const known =
    !enabled ||
    (complete &&
      (!wanted.pullRequests.length || finishedResult.type === "complete") &&
      (!wanted.workItems.length || olderResult.type === "complete"));
  // Once the list is drawn it stays, whatever is fetched for later changes.
  const [ready, setReady] = useState(known);
  if (known && !ready) setReady(true);

  return useMemo(() => {
    const sessions = new Map<string, SessionEntity[]>();
    for (const s of [
      ...recent,
      ...((older ?? []) as readonly { data: unknown }[]).map(
        (row) => row.data as SessionEntity,
      ),
    ]) {
      if (!s.workItemId) continue;
      const list = sessions.get(s.workItemId);
      if (list) list.push(s);
      else sessions.set(s.workItemId, [s]);
    }
    const merged = new Map<string, CodePullRequestEntity[]>();
    for (const pr of codeEntities<CodePullRequestEntity>(finished ?? []))
      for (const { workItemId } of pr.links)
        merged.set(workItemId, [...(merged.get(workItemId) ?? []), pr]);
    const rows = new Map<string, RowWork>();
    const turns = new Map<string, WorkTurn>();
    for (const item of items) {
      const parts = sessions.get(item.id);
      const changes = [
        ...(open.get(item.id) ?? []),
        ...(merged.get(item.id) ?? []).sort((a, b) =>
          (b.mergedAt ?? "").localeCompare(a.mergedAt ?? ""),
        ),
      ];
      const byAgent = changes.some((c) => c.agentId ?? c.agentSessionId);
      if (!parts && !byAgent && !claims.has(item.id)) {
        turns.set(
          item.id,
          isClosedCategory(categoryOf(delivery, item)) ? "over" : "nobody",
        );
        continue;
      }
      const { state, agent } = stateOf({
        item,
        type: typeOf(delivery, item),
        canChange,
        readOnly: Boolean(item.archivedAt),
        conversations: conversationsOf(parts ?? []),
        changes,
        writes: writes.filter((w) => w.workItemId === item.id),
        questionOn: null,
      });
      turns.set(item.id, state.turn);
      const session =
        parts?.find((s) => s.id === state.sessionId) ?? parts?.[0];
      rows.set(
        item.id,
        line(
          state,
          agent,
          session && session.agentCount > 1 ? session : undefined,
        ),
      );
    }
    return { rows, turns, ready };
  }, [
    items,
    recent,
    older,
    finished,
    open,
    claims,
    writes,
    stateOf,
    delivery,
    canChange,
    ready,
  ]);
}
export type WorkStates = ReturnType<typeof useWorkStates>;
