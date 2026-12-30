// The Inbox's Updates digest repeated traffic so it never buries a review
// request or a blocking discussion:
// - conversation traffic, per conversation: a direct conversation, a
//   thread (its replies) or a channel (its top-level messages) is one row
//   ("Ben Ortiz · 2 messages", "3 replies to a thread in #payments from …")
//   instead of one per message. The fan-out already folds unread direct
//   messages and thread replies into one notification by the same rule
//   (`detail.count`, notifications/events.ts); this groups what it did not
//   fold (read rows, channel messages) and counts the messages folded in.
//   Mentions stay their own rows: they are addressed to the person.
// - an agent's failed sessions: one row per agent ("Forge failed 3
//   sessions"), the newest failure's reason under it, instead of one row
//   per failure. A finished session stays its own row.
// Pure, so the browser groups what it loaded and tests can pin the rule.

import { listText, tr } from "@lictory/core/i18n/text";

// Conversation activity that is digested per conversation.
const conversationKinds = new Set([
  "direct_message",
  "channel_message",
  "channel_thread_reply",
]);

type Groupable = {
  id: string;
  organizationId: string;
  kind: string;
  actorName: string | null;
  readAt: string | null;
  detail: Record<string, unknown>;
};

// One row of the feed: a single notification, or several notifications of
// one group (a conversation's messages, an agent's failures), newest first
// (`latest` is the first of `items`).
export type FeedRow<N> = {
  key: string;
  group?: "conversation" | "thread" | "agent_failures";
  latest: N;
  items: N[];
};

const str = (v: unknown) => (typeof v === "string" && v ? v : null);

// Which group a notification joins, if any.
function groupOf(n: Groupable) {
  const channelId = str(n.detail.channelId);
  const root = str(n.detail.threadRootId);
  if (n.kind === "channel_thread_reply" && channelId && root)
    return {
      group: "thread" as const,
      key: `thread:${n.organizationId}:${channelId}:${root}`,
    };
  if (conversationKinds.has(n.kind) && channelId)
    return {
      group: "conversation" as const,
      key: `conversation:${n.organizationId}:${channelId}`,
    };
  // Older notifications name the agent only; its name stands in for its id.
  const agent = str(n.detail.agentId) ?? str(n.detail.agentName);
  if (n.kind === "agent_session_finished" && n.detail.status === "failed")
    return {
      group: "agent_failures" as const,
      key: `agent-failures:${n.organizationId}:${agent ?? "unknown"}`,
    };
  return null;
}

export function digestFeed<N extends Groupable>(
  items: readonly N[],
): FeedRow<N>[] {
  const rows: FeedRow<N>[] = [];
  const byGroup = new Map<string, FeedRow<N>>();
  for (const n of items) {
    const group = groupOf(n);
    if (!group) {
      rows.push({ key: n.id, latest: n, items: [n] });
      continue;
    }
    const row = byGroup.get(group.key);
    if (row) {
      row.items.push(n);
      continue;
    }
    const created = { ...group, latest: n, items: [n] };
    byGroup.set(group.key, created);
    rows.push(created);
  }
  return rows;
}

// How many messages a row stands for: a notification the fan-out folded
// counts every message folded into it.
export function messageCount<N extends Groupable>(row: FeedRow<N>) {
  return row.items.reduce(
    (sum, n) => sum + (typeof n.detail.count === "number" ? n.detail.count : 1),
    0,
  );
}

// "Ada Lovelace", "Ada Lovelace and Ben Ortiz", "Ada Lovelace, Ben Ortiz
// and 2 others", most recent first.
const people = (names: string[]) =>
  listText([
    ...names.slice(0, 2),
    ...(names.length > 2
      ? [
          tr(
            { one: "{count} other", other: "{count} others" },
            { count: names.length - 2 },
          ),
        ]
      : []),
  ]);

// The headline of a digest: who wrote how many messages where, or which
// agent failed how many sessions. Single notifications keep their own
// sentence (describeNotification).
export function describeDigest<N extends Groupable>(
  row: FeedRow<N>,
  formerMember = tr("Former member"),
): string {
  if (row.group === "agent_failures")
    return tr(
      {
        one: "{agent} failed {count} sessions",
        other: "{agent} failed {count} sessions",
      },
      {
        agent: str(row.latest.detail.agentName) ?? tr("An agent"),
        count: row.items.length,
      },
    );
  const from = people([
    ...new Set(row.items.map((n) => n.actorName ?? formerMember)),
  ]);
  const count = messageCount(row);
  const d = row.latest.detail;
  const channel = d.channelKind === "direct" ? null : str(d.channelName);
  if (row.group === "thread")
    return channel
      ? tr(
          {
            one: "{count} reply to a thread in #{channel} from {people}",
            other: "{count} replies to a thread in #{channel} from {people}",
          },
          { count, channel, people: from },
        )
      : tr(
          {
            one: "{count} reply to a thread in a direct message from {people}",
            other:
              "{count} replies to a thread in a direct message from {people}",
          },
          { count, people: from },
        );
  if (channel)
    return tr(
      {
        one: "#{channel} · {count} message from {people}",
        other: "#{channel} · {count} messages from {people}",
      },
      { channel, count, people: from },
    );
  return tr(
    {
      one: "{people} · {count} message",
      other: "{people} · {count} messages",
    },
    { people: from, count },
  );
}

export const unreadIn = <N extends Groupable>(row: FeedRow<N>) =>
  row.items.filter((n) => !n.readAt);
