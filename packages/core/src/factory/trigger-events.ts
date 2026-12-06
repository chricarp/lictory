import { sql } from "drizzle-orm";
import type { ResponsibilityEvent } from "@lictory/core/contracts/responsibilities";
import type { Tx } from "@lictory/core/domain/service";

// The responsibility trigger outbox (docs/internals/agents-at-work.md#responsibilities).
// Work item, channel and session events are queued by database triggers
// (migration 0069), so every writer of those rows queues them at no cost to
// its statements. Producers outside those tables (the code host's issues,
// pull requests and checks) call this in the transaction that recorded the
// change. One statement, which writes nothing unless an active
// responsibility of the organization listens to the event; a replayed
// change queues once (`dedupeKey`). Identifiers only: the agent reads the
// subject with its own tools.
export async function queueTriggerEvent(
  tx: Tx,
  event: {
    organizationId: string;
    event: ResponsibilityEvent;
    dedupeKey: string;
    projectId?: string | null;
    workItemId?: string | null;
    repositoryId?: string | null;
    channelId?: string | null;
    subject: Record<string, string | number | null>;
    actorUserId?: string | null;
    actorAgentId?: string | null;
  },
) {
  await tx.execute(sql`
    insert into agent_trigger_event
      (id, organization_id, event, dedupe_key, project_id, work_item_id,
       repository_id, channel_id, subject, actor_user_id, actor_agent_id)
    select gen_random_uuid()::text, ${event.organizationId}, ${event.event},
      ${event.dedupeKey}, ${event.projectId ?? null}, ${event.workItemId ?? null},
      ${event.repositoryId ?? null}, ${event.channelId ?? null},
      ${JSON.stringify(event.subject)}::jsonb, ${event.actorUserId ?? null},
      ${event.actorAgentId ?? null}
    where agent_trigger_wanted(${event.organizationId}, ${event.event})
    on conflict do nothing`);
}
