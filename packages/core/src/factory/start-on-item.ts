import { and, eq } from "drizzle-orm";
import { claimability } from "@lictory/core/claims/claimability";
import { projectFacts } from "@lictory/core/claims/service";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import {
  organizationDirectory,
  type Actor,
  type Database,
  type MutationOutcome,
  type Tx,
} from "@lictory/core/domain/service";
import {
  publishSessionEvent,
  type SessionThreadEvent,
} from "@lictory/core/factory/ports";
import { itemInProgress } from "@lictory/core/factory/send-back";
import {
  derivedId,
  startSessionIn,
  type StartSessionInput,
} from "@lictory/core/factory/sessions";
import { lockFactory } from "@lictory/core/factory/store";

// A session a person starts on an existing item, which starts the item too:
// its board card, and every page and channel naming it, then say that it is
// worked on, and by whom, and its Definition of Done can complete it.
export async function startSessionOnItem(
  db: Database,
  actor: Actor,
  input: StartSessionInput & { workItemId: string },
  effects: { applied?(outcome: MutationOutcome): void } = {},
) {
  const { organizationId, workItemId } = input;
  const events: SessionThreadEvent[] = [];
  const session = await db.transaction(async (tx) => {
    // Exclusive from the start, as `startTask`: the item may move.
    await lockFactory(tx, actor.userId, organizationId);
    const session = await startSessionIn(
      tx,
      { userId: actor.userId, agent: actor.agentScope ?? null },
      input,
      (event) => events.push(event),
      { onItem: true },
    );
    if (
      !session.readOnly &&
      (await changesCode(tx, organizationId, session.agentId)) &&
      (await mayStart(tx, organizationId, workItemId))
    )
      try {
        await tx.transaction((inner) =>
          itemInProgress(
            inner,
            actor,
            {
              organizationId,
              mutationId: derivedId(session.id, "startItem"),
              unassignedTo: actor.userId,
            },
            workItemId,
            effects,
          ),
        );
      } catch (error) {
        // Who may start the agent need not be allowed to move the item.
        if (!(error instanceof DomainError)) throw error;
      }
    return session;
  });
  for (const event of events) await publishSessionEvent(event);
  return session;
}

// An agent that changes code; the others read, or write in Lictory.
async function changesCode(tx: Tx, organizationId: string, agentId: string) {
  const [agent] = await tx
    .select({ kind: s.agent.kind, access: s.agent.access })
    .from(s.agent)
    .where(
      and(eq(s.agent.organizationId, organizationId), eq(s.agent.id, agentId)),
    );
  return agent?.kind === "runner" && agent.access !== "read";
}

// Work whose scope is agreed. An agent may also be started to help before
// that; the item then stays where it is.
async function mayStart(tx: Tx, organizationId: string, workItemId: string) {
  const [item] = await tx
    .select({ projectId: s.workItem.projectId })
    .from(s.workItem)
    .where(
      and(
        eq(s.workItem.organizationId, organizationId),
        eq(s.workItem.id, workItemId),
      ),
    );
  if (!item) return false;
  const { items, facts } = await projectFacts(
    tx,
    organizationId,
    item.projectId,
    await organizationDirectory(tx, organizationId),
    new Date(),
    { itemId: workItemId },
  );
  return claimability(
    items.find((i) => i.id === workItemId)!,
    facts,
  ).reasons.every(
    // What keeps the factory off an item is no reason against a person who
    // chose it.
    (r) => r.code === "pull_request_linked" || r.code === "not_selected",
  );
}
