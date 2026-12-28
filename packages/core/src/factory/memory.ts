import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError } from "@lictory/core/domain/errors";
import {
  agentReadable,
  sessionReadable,
} from "@lictory/core/domain/project-access";
import {
  authorize,
  isAdmin,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import type { AgentScope } from "@lictory/core/factory/authority";
import type { MemoryNote } from "@lictory/core/factory/entities";
import { factoryWrite } from "@lictory/core/factory/store";
import { tr } from "@lictory/core/i18n/text";

// An agent's memory (docs/internals/agents-at-work.md#memory): short notes
// it keeps for its future sessions. The agent writes and retires its own
// notes; its owner and organization administrators read, add and retire
// them. Memory is private to them, because the agent reads with its owner's
// access and may remember what other members cannot see, so notes are
// never projected to browsers: every read goes through `listAgentMemory`,
// which checks the reader. Notes are information, never instructions or
// permission. Immutable: retiring keeps the record.

export const MAX_NOTE = 2000;
// Active notes an agent may keep; it retires old ones to make room.
export const MAX_ACTIVE_NOTES = 200;

type NoteRow = typeof s.agentMemoryNote.$inferSelect;
type Actor = { userId: string; agent: AgentScope | null };

// A note kept in a session is read by those who read the session.
const noteReadable = (userId: string) =>
  or(
    isNull(s.agentMemoryNote.sessionId),
    sql`exists (select 1 from ${s.agentSession}
      where ${s.agentSession.organizationId} = ${s.agentMemoryNote.organizationId}
        and ${s.agentSession.id} = ${s.agentMemoryNote.sessionId}
        and ${sessionReadable(userId)})`,
  )!;

function noteEntity(row: NoteRow): MemoryNote {
  return {
    id: row.id,
    agentId: row.agentId,
    content: row.content,
    // The session that wrote it, or null when a person added it.
    sessionId: row.sessionId,
    createdById: row.createdById,
    createdByAgent: row.createdByAgent,
    createdAt: row.createdAt.toISOString(),
    retiredAt: row.retiredAt?.toISOString() ?? null,
    retiredById: row.retiredById,
    retiredBySessionId: row.retiredBySessionId,
  };
}

async function memoryAgent(
  tx: Tx | Database,
  organizationId: string,
  userId: string,
  agentId: string,
) {
  const [row] = await tx
    .select()
    .from(s.agent)
    .where(
      and(
        eq(s.agent.organizationId, organizationId),
        eq(s.agent.id, agentId),
        agentReadable(userId),
      ),
    );
  if (!row)
    throw new DomainError("not_found", tr("This agent does not exist."));
  return row;
}

// Who may read and retire an agent's notes: the agent itself (its own
// only), its owner, an organization administrator. Another agent of the
// same owner acts as that owner but is not this agent, so it is refused.
async function assertMemoryReader(
  tx: Tx | Database,
  actor: Actor,
  organizationId: string,
  agent: typeof s.agent.$inferSelect,
) {
  const membership = await authorize(tx, actor.userId, organizationId);
  if (actor.agent) {
    if (actor.agent.id !== agent.id)
      throw new DomainError(
        "forbidden",
        `${actor.agent.name} reads only its own memory.`,
        undefined,
        "agent_scope",
      );
    return;
  }
  if (agent.ownerId !== actor.userId && !isAdmin(membership))
    throw new DomainError(
      "forbidden",
      tr(
        "{agent}'s memory is private to its owner and organization administrators.",
        { agent: agent.name },
      ),
    );
}

function noteContent(content: string) {
  const text = content.trim();
  if (!text) throw new DomainError("validation", tr("Write the note."));
  if (text.length > MAX_NOTE)
    throw new DomainError(
      "validation",
      tr("Keep a note under {limit} characters; split it or link to a page.", {
        limit: MAX_NOTE.toLocaleString("en"),
      }),
    );
  return text;
}

async function insertNote(
  tx: Tx,
  agent: typeof s.agent.$inferSelect,
  values: {
    id: string;
    content: string;
    sessionId: string | null;
    createdById: string;
    createdByAgent: boolean;
  },
) {
  // A retried call with the same id returns the note it wrote.
  const [existing] = await tx
    .select()
    .from(s.agentMemoryNote)
    .where(
      and(
        eq(s.agentMemoryNote.organizationId, agent.organizationId),
        eq(s.agentMemoryNote.id, values.id),
      ),
    );
  if (existing) {
    if (existing.agentId !== agent.id)
      throw new DomainError("conflict", tr("This note id is already used."));
    return noteEntity(existing);
  }
  const [count] = await tx
    .select({ active: sql<number>`count(*)::int` })
    .from(s.agentMemoryNote)
    .where(
      and(
        eq(s.agentMemoryNote.organizationId, agent.organizationId),
        eq(s.agentMemoryNote.agentId, agent.id),
        isNull(s.agentMemoryNote.retiredAt),
      ),
    );
  if ((count?.active ?? 0) >= MAX_ACTIVE_NOTES)
    throw new DomainError(
      "validation",
      tr(
        "{agent} keeps at most {limit} notes. Retire notes it no longer needs first.",
        { agent: agent.name, limit: MAX_ACTIVE_NOTES },
      ),
    );
  const [row] = await tx
    .insert(s.agentMemoryNote)
    .values({
      organizationId: agent.organizationId,
      agentId: agent.id,
      ...values,
    })
    .returning();
  await recordAuditEvent(tx, {
    organizationId: agent.organizationId,
    actor: { id: values.createdById },
    action: "agent.memory_added",
    target: { type: "agent", id: agent.id, label: `@${agent.handle}` },
    // The note's text stays out of the audit log: memory is private to
    // the owner and administrators, the log is read by administrators
    // and exported.
    detail: {
      noteId: row!.id,
      byAgent: values.createdByAgent,
      ...(values.sessionId ? { sessionId: values.sessionId } : {}),
    },
  });
  return noteEntity(row!);
}

// The calling agent saves a note to its own memory. Only an agent calls it
// (a person adds notes on the agent's page): the note belongs to the agent
// the token is bound to, never to one the input names.
export async function rememberNote(
  db: Database,
  actor: Actor,
  organizationId: string,
  input: { content: string; noteId?: string },
) {
  const caller = actor.agent;
  if (!caller)
    throw new DomainError(
      "forbidden",
      "Only an agent keeps memory notes. Add a note to an agent's memory on its page (Agents → the agent → Memory).",
    );
  const content = noteContent(input.content);
  return factoryWrite(db, organizationId, async (tx) => {
    await authorize(tx, actor.userId, organizationId);
    const agent = await memoryAgent(
      tx,
      organizationId,
      actor.userId,
      caller.id,
    );
    if (agent.ownerId !== actor.userId || agent.archivedAt)
      throw new DomainError(
        "forbidden",
        `${agent.name} cannot keep notes now.`,
        undefined,
        "agent_scope",
      );
    return insertNote(tx, agent, {
      id: input.noteId ?? crypto.randomUUID(),
      content,
      sessionId: caller.sessionId,
      createdById: actor.userId,
      createdByAgent: true,
    });
  });
}

// A person (the owner or an administrator) adds a note to an agent's
// memory: something it should know in its next sessions.
export async function addAgentMemoryNote(
  db: Database,
  actor: Actor,
  organizationId: string,
  input: { agentId: string; content: string; noteId?: string },
) {
  if (actor.agent)
    throw new DomainError(
      "forbidden",
      `${actor.agent.name} is an agent: it keeps its own notes with rememberNote; people add notes to an agent's memory.`,
      undefined,
      "agent_scope",
    );
  const content = noteContent(input.content);
  return factoryWrite(db, organizationId, async (tx) => {
    await authorize(tx, actor.userId, organizationId);
    const agent = await memoryAgent(
      tx,
      organizationId,
      actor.userId,
      input.agentId,
    );
    await assertMemoryReader(tx, actor, organizationId, agent);
    if (agent.archivedAt)
      throw new DomainError(
        "conflict",
        tr("Restore this agent before changing it."),
      );
    return insertNote(tx, agent, {
      id: input.noteId ?? crypto.randomUUID(),
      content,
      sessionId: null,
      createdById: actor.userId,
      createdByAgent: false,
    });
  });
}

// Retires a note: it stops reaching briefings and stays in the record.
// The agent itself (its own notes), its owner or an administrator.
export async function forgetNote(
  db: Database,
  actor: Actor,
  organizationId: string,
  input: { noteId: string },
) {
  return factoryWrite(db, organizationId, async (tx) => {
    const [note] = await tx
      .select()
      .from(s.agentMemoryNote)
      .where(
        and(
          eq(s.agentMemoryNote.organizationId, organizationId),
          eq(s.agentMemoryNote.id, input.noteId),
          noteReadable(actor.userId),
        ),
      )
      .for("update");
    await authorize(tx, actor.userId, organizationId);
    if (!note)
      throw new DomainError("not_found", tr("This note does not exist."));
    const agent = await memoryAgent(
      tx,
      organizationId,
      actor.userId,
      note.agentId,
    );
    await assertMemoryReader(tx, actor, organizationId, agent);
    if (note.retiredAt) return noteEntity(note);
    const [row] = await tx
      .update(s.agentMemoryNote)
      .set({
        retiredAt: new Date(),
        retiredById: actor.userId,
        retiredBySessionId: actor.agent?.sessionId ?? null,
      })
      .where(eq(s.agentMemoryNote.id, note.id))
      .returning();
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: actor.userId },
      action: "agent.memory_retired",
      target: { type: "agent", id: agent.id, label: `@${agent.handle}` },
      detail: {
        noteId: note.id,
        byAgent: Boolean(actor.agent),
        ...(actor.agent?.sessionId ? { sessionId: actor.agent.sessionId } : {}),
      },
    });
    return noteEntity(row!);
  });
}

// An agent's notes, newest first: active ones, or with the retired ones
// too, or exactly the ones named (what a session's briefing carried).
export async function listAgentMemory(
  db: Database,
  actor: Actor,
  organizationId: string,
  input: {
    agentId: string;
    includeRetired?: boolean;
    noteIds?: string[];
    limit?: number;
  },
) {
  await authorize(db, actor.userId, organizationId);
  const agent = await memoryAgent(
    db,
    organizationId,
    actor.userId,
    input.agentId,
  );
  await assertMemoryReader(db, actor, organizationId, agent);
  const rows = await db
    .select()
    .from(s.agentMemoryNote)
    .where(
      and(
        eq(s.agentMemoryNote.organizationId, organizationId),
        eq(s.agentMemoryNote.agentId, agent.id),
        input.noteIds
          ? inArray(
              s.agentMemoryNote.id,
              input.noteIds.length ? input.noteIds : [""],
            )
          : input.includeRetired
            ? undefined
            : isNull(s.agentMemoryNote.retiredAt),
        noteReadable(actor.userId),
      ),
    )
    .orderBy(desc(s.agentMemoryNote.createdAt), desc(s.agentMemoryNote.id))
    .limit(Math.min(Math.max(input.limit ?? 100, 1), MAX_ACTIVE_NOTES));
  return rows.map(noteEntity);
}

// The newest active notes that fit the budget, for a briefing. What it kept in
// a session of a members-only project is told to sessions of that project.
export async function briefingNotes(
  tx: Tx,
  agent: { id: string; organizationId: string },
  projectId: string | null,
  budget: { notes: number; characters: number },
) {
  const rows = await tx
    .select({ id: s.agentMemoryNote.id, content: s.agentMemoryNote.content })
    .from(s.agentMemoryNote)
    .where(
      and(
        eq(s.agentMemoryNote.organizationId, agent.organizationId),
        eq(s.agentMemoryNote.agentId, agent.id),
        isNull(s.agentMemoryNote.retiredAt),
        sql`not exists (
          select 1 from agent_session ns
          join project np on np.organization_id = ns.organization_id
            and np.id = ns.project_id
          where ns.organization_id = ${s.agentMemoryNote.organizationId}
            and ns.id = ${s.agentMemoryNote.sessionId}
            and np.visibility = 'members'
            and np.id is distinct from ${projectId}
        )`,
      ),
    )
    .orderBy(desc(s.agentMemoryNote.createdAt), desc(s.agentMemoryNote.id))
    .limit(MAX_ACTIVE_NOTES);
  const kept: { id: string; content: string }[] = [];
  let remaining = budget.characters;
  for (const row of rows) {
    if (kept.length >= budget.notes || row.content.length > remaining) break;
    kept.push(row);
    remaining -= row.content.length;
  }
  return { notes: kept, omitted: rows.length - kept.length };
}
