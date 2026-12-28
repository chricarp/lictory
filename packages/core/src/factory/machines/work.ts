import { createHash } from "node:crypto";
import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
} from "drizzle-orm";
import type { z } from "zod";
import { agentSession } from "@lictory/core/contracts/state-machines";
import * as s from "@lictory/core/db/schema";
import { asChosen } from "@lictory/core/factory/chosen-model";
import { membersOf } from "@lictory/core/factory/machines/members";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError, requireStep } from "@lictory/core/domain/errors";
import type { Database, Tx } from "@lictory/core/domain/service";
import { versionOf } from "@lictory/core/code/held";
import { checkReopen } from "@lictory/core/factory/task-tree";
import { secretsOnceMore } from "@lictory/core/factory/environment";
import {
  invalid,
  own,
  saveAttempt,
  type Machine,
} from "@lictory/core/factory/machines/base";
import {
  withLease,
  type Held,
  type Lease,
} from "@lictory/core/factory/machines/lease";
import {
  attemptsOf,
  moveSession,
} from "@lictory/core/factory/machines/recovery";
import {
  agentOf,
  memberName,
  steerable,
  writeAndPublish,
  type SessionActor,
} from "@lictory/core/factory/sessions";
import {
  appendEvents,
  mayPublish,
  projectSession,
  updateSession,
  type SessionRow,
} from "@lictory/core/factory/store";
import {
  knownSessionRepository,
  resolveSessionWorkspace,
} from "@lictory/core/factory/ports";
import { openBytes, sealBytes } from "@lictory/core/lib/credentials";
import {
  fileName,
  filePath,
  MAX_AGENT_FILES,
  MAX_FILE,
  MOST_AGENT_FILES,
  type JobFile,
} from "@lictory/machine-protocol/files";
import { memberRef } from "@lictory/machine-protocol/protocol";
import type {
  diffRequest,
  finishRequest,
  gitCredentialRequest,
  gitCredentialResponse,
  sessionRequest,
  workRequest,
} from "@lictory/machine-protocol/protocol";
import { tr } from "@lictory/core/i18n/text";

// What an agent made and what it knows, kept with Lictory: the change people
// read, the commits a code host does not take, the files it hands over, and
// its own conversation for the next attempt.

type Body<T extends z.ZodType> = Omit<z.output<T>, "leaseToken">;

// ---------------------------------------------------------- the change

export const saveChange = (
  db: Database,
  by: Machine,
  lease: Lease,
  { base, head, files, truncated, patch, memberId }: Body<typeof diffRequest>,
) =>
  withLease(db, by, lease, async ({ tx, session, held }) => {
    if (memberId) {
      await tx
        .update(s.memberWork)
        .set({ files, truncated, patch, base })
        .where(
          and(
            treeOf(session, held.generation, memberId),
            eq(s.memberWork.head, head),
          ),
        );
      return;
    }
    const values = {
      attemptId: held.id,
      base,
      head,
      files,
      truncated,
      patch,
      updatedAt: sql`now()`,
    };
    await tx
      .insert(s.sessionChange)
      .values({
        sessionId: session.id,
        organizationId: session.organizationId,
        ...values,
      })
      .onConflictDoUpdate({ target: s.sessionChange.sessionId, set: values });
  });

const workOf = (session: SessionRow) =>
  and(
    eq(s.sessionWork.organizationId, session.organizationId),
    eq(s.sessionWork.sessionId, session.id),
  );
// The code host has the work, so nobody needs it here.
export const dropWork = (tx: Tx, session: SessionRow) =>
  tx
    .delete(s.sessionWork)
    .where(workOf(session))
    .returning({ sessionId: s.sessionWork.sessionId });

// Takes commits the code host did not. The next attempt starts from them.
export const keepWork = (
  db: Database,
  by: Machine,
  lease: Lease,
  { base, head, member }: Body<typeof workRequest>,
  bundle: Buffer,
) =>
  withLease(db, by, lease, async ({ tx, session, held }) => {
    if (session.readOnly)
      throw invalid("This session only reads. It has no work to keep.");
    if (member) {
      const { id: memberId, path, branch, ref } = member;
      const t = s.memberWork;
      const { generation } = held;
      if (ref !== null && ref !== memberRef(session.id, generation, memberId))
        throw invalid("The saved ref belongs to another member.");
      if (member.removed) {
        // Keep the candidate and its bundle available for inspection.
        await tx
          .update(t)
          .set({ removed: true })
          .where(
            and(
              eq(t.organizationId, session.organizationId),
              eq(t.sessionId, session.id),
              eq(t.memberId, memberId),
              eq(t.path, path),
              eq(t.branch, branch),
              eq(t.head, head),
            ),
          );
        return;
      }
      const values = {
        removed: false,
        savedAt: sql`now()`,
        path,
        branch,
        ref,
        base,
        head,
        bundle: ref ? null : bundle,
      };
      const saved = await tx
        .insert(t)
        .values({
          organizationId: session.organizationId,
          sessionId: session.id,
          generation,
          memberId,
          ...values,
        })
        .onConflictDoUpdate({
          target: [t.organizationId, t.sessionId, t.generation, t.memberId],
          set: { ...values, files: [], patch: null, truncated: true },
          setWhere: and(
            eq(t.organizationId, session.organizationId),
            sql`(${t.head} <> ${head} or ${t.path} <> ${path} or ${t.branch} <> ${branch} or ${t.removed})`,
          ),
        })
        .returning({ id: t.memberId });
      if (saved.length && session.recoveries)
        await updateSession(tx, session, { recoveries: 0 });
      return;
    }
    const values = {
      attemptId: held.id,
      base,
      head,
      bundle,
      createdAt: sql`now()`,
    };
    await tx
      .insert(s.sessionWork)
      .values({
        sessionId: session.id,
        organizationId: session.organizationId,
        ...values,
      })
      .onConflictDoUpdate({ target: s.sessionWork.sessionId, set: values });
    await updateSession(tx, session, {
      checkpointRef: null,
      checkpointSha: head,
      ...(head !== session.checkpointSha && { recoveries: 0 }),
    });
  });

const treeOf = (session: SessionRow, generation: number, id: string) =>
  and(
    eq(s.memberWork.organizationId, session.organizationId),
    eq(s.memberWork.sessionId, session.id),
    eq(s.memberWork.generation, generation),
    eq(s.memberWork.memberId, id),
  );
export const readWork = (
  db: Database,
  by: Machine,
  lease: Lease,
  member?: { id: string; generation: number },
  main = false,
) =>
  withLease(db, by, lease, async ({ tx, session }) => {
    if (main) {
      const repo = await knownSessionRepository(tx, session);
      if (!repo?.held?.head || repo.id !== session.repositoryId)
        throw invalid("No saved main branch for this session.");
      const [version] = await tx
        .select({ bundle: s.codeBundle.bundle })
        .from(s.codeBundle)
        .where(versionOf(session.organizationId, repo.id, repo.held.head));
      if (!version) throw invalid("Main is no longer available.");
      return Buffer.from(version.bundle);
    }
    if (member) {
      // A newer save may have put the same commit on a ref which is now gone.
      const t = s.memberWork;
      const recorded = tx
        .select({ head: t.head })
        .from(t)
        .where(treeOf(session, member.generation, member.id));
      const [tree] = await tx
        .select({ bundle: t.bundle })
        .from(t)
        .where(
          and(
            eq(t.organizationId, session.organizationId),
            eq(t.sessionId, session.id),
            inArray(t.head, recorded),
            isNotNull(t.bundle),
          ),
        )
        .orderBy(desc(t.generation))
        .limit(1);
      if (!tree?.bundle) throw invalid("This member has no saved bundle.");
      return Buffer.from(tree.bundle);
    }
    const [found] = await tx
      .select({ bundle: s.sessionWork.bundle })
      .from(s.sessionWork)
      .where(workOf(session));
    if (!found) throw invalid("Lictory no longer has this work.");
    return Buffer.from(found.bundle);
  });

// Where the next attempt finds what the last one saved.
export async function savedTrees(tx: Tx, session: SessionRow) {
  const t = s.memberWork;
  // A shared child may have saved the same checkout under its own ID.
  // Rank before excluding removals so an older copy never comes back.
  const newest = (key: typeof t.path | typeof t.branch | typeof t.memberId) =>
    sql<number>`row_number() over (partition by ${key} order by ${t.generation} desc, ${t.savedAt} desc, ${t.memberId})`;
  const ranked = tx
    .select({
      id: t.memberId,
      generation: t.generation,
      path: t.path,
      branch: t.branch,
      head: t.head,
      ref: t.ref,
      removed: t.removed,
      savedAt: t.savedAt,
      byMember: newest(t.memberId).as("by_member"),
      byPath: newest(t.path).as("by_path"),
      byBranch: newest(t.branch).as("by_branch"),
    })
    .from(t)
    .where(
      and(
        eq(t.organizationId, session.organizationId),
        eq(t.sessionId, session.id),
      ),
    )
    .as("ranked");
  const m = s.sessionMember;
  return tx
    .select({
      id: ranked.id,
      name: sql<string | null>`${m.data}->>'name'`,
      generation: ranked.generation,
      path: ranked.path,
      branch: ranked.branch,
      head: ranked.head,
      ref: ranked.ref,
    })
    .from(ranked)
    .leftJoin(
      m,
      and(
        eq(m.organizationId, session.organizationId),
        eq(m.sessionId, session.id),
        eq(m.generation, ranked.generation),
        eq(m.memberId, ranked.id),
      ),
    )
    .where(
      and(
        eq(ranked.byMember, 1),
        eq(ranked.byPath, 1),
        eq(ranked.byBranch, 1),
        eq(ranked.removed, false),
      ),
    )
    .orderBy(desc(ranked.generation), desc(ranked.savedAt), ranked.id);
}
export async function savedWork(tx: Tx, session: SessionRow) {
  const [kept] = await tx
    .select({ head: s.sessionWork.head })
    .from(s.sessionWork)
    .where(workOf(session));
  return kept
    ? { resumeRef: null, resumeSha: kept.head }
    : { resumeRef: session.checkpointRef, resumeSha: session.checkpointSha };
}

// A continuation begins with what the session before it saved: a code host
// may never have had it.
export async function inheritWork(
  tx: Tx,
  session: SessionRow,
): Promise<SessionRow> {
  if (session.generation || !session.parentSessionId) return session;
  const { organizationId } = session;
  const [parent] = await tx
    .select()
    .from(s.agentSession)
    .where(own(s.agentSession, organizationId, session.parentSessionId));
  if (!parent || !sameWork(session, parent)) return session;
  // A continuation can still choose another solution, even when the host never took the branch.
  if (await mayInherit(tx, session, parent)) {
    const t = s.memberWork;
    const trees = await savedTrees(tx, parent);
    for (const tree of trees) {
      await tx.execute(sql`insert into ${t} (organization_id,session_id,generation,member_id,path,branch,base,head,ref,bundle,files,truncated,patch)
        select organization_id,${session.id},0,member_id,path,branch,base,head,ref,bundle,files,truncated,patch
        from ${t} where ${treeOf(parent, tree.generation, tree.id)} on conflict do nothing`);
    }
  }
  if (!parent.checkpointSha && !parent.checkpointRef) return session;
  const [kept] = await tx.select().from(s.sessionWork).where(workOf(parent));
  if (kept)
    await tx
      .insert(s.sessionWork)
      .values({ ...kept, sessionId: session.id })
      .onConflictDoNothing();
  return updateSession(tx, session, {
    baseSha: parent.baseSha,
    checkpointRef: parent.checkpointRef,
    checkpointSha: parent.checkpointSha,
  });
}

// What the session's branch held when Lictory last looked. Null: nothing to
// hold on to, or a person sent the session back since, who decides about the
// branch as it is now.
export async function lastBranch(
  tx: Tx,
  session: SessionRow,
): Promise<string | null> {
  if (session.nextReason === "retry" || session.nextReason === "follow_up")
    return null;
  const a = s.sessionAttempt;
  const [last] = await tx
    .select({
      sha: sql<
        string | null
      >`case when ${a.publication} in ('updated', 'unchanged', 'emptied')
        then coalesce(${a.headSha}, ${a.startSha}) else ${a.startSha} end`,
    })
    .from(a)
    .where(and(attemptsOf(session), isNotNull(a.startedAt)))
    .orderBy(desc(a.generation))
    .limit(1);
  return last?.sha ?? null;
}

// Notes what became of an attempt's work. Returns what the session keeps.
export async function recordPublication(
  { tx, session, held }: Pick<Held, "tx" | "session" | "held">,
  input: Pick<
    z.output<typeof finishRequest>,
    "publication" | "headSha" | "held" | "machineCheck" | "pushed"
  >,
): Promise<Pick<Partial<SessionRow>, "checkpointSha">> {
  const { publication = null, headSha = null, held: problem } = input;
  await saveAttempt(tx, held, {
    publication: problem ? "kept" : publication,
    headSha,
  });
  if (problem || !publication || publication === "kept") return {};
  if (
    publication === "updated" &&
    input.pushed &&
    session.repositoryId &&
    (await knownSessionRepository(tx, session))?.held
  ) {
    const c = s.sessionChange;
    const [diff] = await tx
      .select()
      .from(c)
      .where(
        and(
          eq(c.organizationId, session.organizationId),
          eq(c.sessionId, session.id),
          eq(c.attemptId, held.id),
        ),
      );
    const [work] = await tx.select().from(s.sessionWork).where(workOf(session));
    if (
      !headSha ||
      input.machineCheck?.head !== headSha ||
      input.pushed.headSha !== headSha ||
      diff?.head !== headSha ||
      work?.head !== headSha ||
      work.attemptId !== held.id ||
      work.base !== diff.base ||
      !work.bundle
        .toString("utf8", 0, 100)
        .startsWith("# v2 git bundle\n" + headSha + " refs/")
    )
      throw invalid(
        "The saved commit, change and test run must match. Retry the task.",
      );
    await tx
      .insert(s.codeBundle)
      .values({
        organizationId: session.organizationId,
        repositoryId: session.repositoryId,
        head: headSha,
        base: work.base,
        bundle: work.bundle,
        files: diff.files,
        passed: input.machineCheck.passed,
      })
      .onConflictDoNothing();
    return {};
  }
  // Its bundle was the only place of that commit.
  return (await dropWork(tx, session)).length ? { checkpointSha: null } : {};
}

// ------------------------------------------------------- publish again

// Brings saved work to the code host again, without the agent.
export const publishSessionAgain = (
  db: Database,
  actor: SessionActor,
  input: { organizationId: string; sessionId: string },
) =>
  writeAndPublish(db, input.organizationId, async (tx, publish) => {
    const { session } = await steerable(
      tx,
      actor,
      input.organizationId,
      input.sessionId,
      { only: "responsible" },
    );
    requireStep(agentSession, session.status, "publish");
    await checkReopen(tx, session);
    if (!(await mayPublish(tx, session)))
      throw new DomainError(
        "conflict",
        tr(
          "This session was already published or continued. Check the latest session.",
        ),
        undefined,
        "invalid_state",
      );
    const name = await memberName(tx, actor.userId);
    const row = await moveSession(
      tx,
      session,
      {
        status: "queued",
        nextReason: "publish",
        recoveries: 0,
        notBefore: null,
        error: null,
        completedAt: null,
      },
      {
        phase: "queued",
        message: tr("{name} has the saved work published again.", { name }),
      },
      publish,
    );
    return { sessionId: row.id, status: row.status };
  });

// -------------------------------------------------------- the code host

// A short-lived credential for this session's repository only. Held by the
// machine itself, never by the agent.
export async function gitCredential(
  db: Database,
  by: Machine,
  lease: Lease,
  purpose: z.output<typeof gitCredentialRequest>["purpose"],
): Promise<z.input<typeof gitCredentialResponse>> {
  const found = await withLease(db, by, lease, async ({ tx, session }) => {
    if (purpose === "publish" && session.readOnly)
      throw invalid("This session only reads. It publishes nothing.");
    return { ...session, ownerId: (await agentOf(tx, session)).ownerId };
  });
  // Outside the transaction: the code host may take its time.
  const workspace = await resolveSessionWorkspace(found!).catch((error) => {
    throw error instanceof DomainError ? invalid(error.message) : error;
  });
  return workspace?.auth ?? null;
}

// What the assignment named in `secretIds`, as it is now.
export const secretsFor = (db: Database, by: Machine, lease: Lease) =>
  withLease(db, by, lease, async ({ tx, session, held }) => {
    if (!held.secretIds.length) return [];
    const known = await knownSessionRepository(tx, session);
    const secrets = await secretsOnceMore(
      tx,
      session,
      known?.id,
      held.secretIds,
      by.ownerId,
    ).catch((error) => {
      throw error instanceof DomainError ? invalid(error.message) : error;
    });
    if (secrets.length)
      await recordAuditEvent(tx, {
        organizationId: session.organizationId,
        actor: null,
        action: "agent_session.secrets_reread",
        target: { type: "agentSession", id: session.id, label: session.title },
        detail: { machine: by.name, names: secrets.map(({ name }) => name) },
      });
    return secrets;
  });

// Which of these sessions are over, so that a machine short of room knows
// whose files may go.
export const endedSessions = (
  db: Database,
  by: Machine,
  lease: Lease,
  ids: string[],
) =>
  withLease(db, by, lease, async ({ tx, session }) => {
    if (!ids.length) return [];
    const rows = await tx
      .select({ id: s.agentSession.id, status: s.agentSession.status })
      .from(s.agentSession)
      .where(
        and(
          eq(s.agentSession.organizationId, session.organizationId),
          inArray(s.agentSession.id, ids),
        ),
      );
    return rows
      .filter((row) => !agentSession.allows(row.status, "cancel"))
      .map((row) => row.id);
  });

// ----------------------------------------------------- the conversation

const CONVERSATION = "session.conversation";
const conversationOf = (session: SessionRow) =>
  and(
    eq(s.sessionConversation.organizationId, session.organizationId),
    eq(s.sessionConversation.sessionId, session.id),
  );

// The agent's own files of its conversation, so that a later attempt goes on
// where this one was. They hold whatever the agent saw. Nobody but the
// session's next attempt reads them. An empty one takes back the last.
export const keepConversation = (
  db: Database,
  by: Machine,
  lease: Lease,
  { inputSeq }: Body<typeof sessionRequest>,
  archive: Buffer,
) =>
  withLease(db, by, lease, async ({ tx, session, held }) => {
    if (!archive.length) {
      await tx.delete(s.sessionConversation).where(conversationOf(session));
      return;
    }
    const values = {
      attemptId: held.id,
      inputSequence: inputSeq,
      archive: sealBytes(
        session.organizationId,
        CONVERSATION,
        session.id,
        archive,
      ),
      createdAt: sql`now()`,
    };
    await tx
      .insert(s.sessionConversation)
      .values({
        sessionId: session.id,
        organizationId: session.organizationId,
        ...values,
      })
      .onConflictDoUpdate({
        target: s.sessionConversation.sessionId,
        set: values,
      });
  });

function sameWork(session: SessionRow, parent: SessionRow) {
  return (
    parent.id === session.parentSessionId &&
    parent.organizationId === session.organizationId &&
    parent.agentId === session.agentId &&
    parent.workItemId === session.workItemId &&
    parent.projectId === session.projectId &&
    parent.repositoryId === session.repositoryId &&
    parent.repositoryUrl === session.repositoryUrl &&
    parent.branch === session.branch &&
    parent.baseBranch === session.baseBranch &&
    parent.readOnly === session.readOnly
  );
}

// A session and those before it.
const chainOf = ({ id, organizationId }: SessionRow) => sql`
  with recursive chain(id, parent_id) as (
    select id, parent_session_id from ${s.agentSession}
      where organization_id = ${organizationId} and id = ${id}
    union
    select a.id, a.parent_session_id from ${s.agentSession} a
      join chain on a.id = chain.parent_id
      where a.organization_id = ${organizationId}
  ) select id from chain`;

// Whether a session may go on in the conversation of the one it continues:
// the same agent on the same work, with the same right to write. What
// somebody's own model connection paid for goes on for that person only, and
// a conversation holds those before it.
async function mayInherit(tx: Tx, session: SessionRow, parent: SessionRow) {
  if (!sameWork(session, parent)) return false;
  // Another coding tool cannot read it.
  const [agent] = await tx
    .select({ harness: s.agent.harness })
    .from(s.agent)
    .where(own(s.agent, session.organizationId, session.agentId));
  if (
    !agent ||
    asChosen(agent, session).harness !== asChosen(agent, parent).harness
  )
    return false;
  const [foreign] = await tx.execute(sql`
    select 1 from ${s.sessionAttempt} t
      join (${chainOf(parent)}) chain on chain.id = t.session_id
      cross join lateral (select t.connection_id as id union all select value from jsonb_each_text(t.crew_connections)) granted
      left join ${s.modelConnection} c
        on c.id = granted.id and c.organization_id = t.organization_id
      where t.organization_id = ${parent.organizationId}
        and t.reason <> 'publish'
        and granted.id is distinct from 'installation:' || t.organization_id
        and (c.id is null or (c.owner_id is not null and c.owner_id <> ${session.requestedById}))
      limit 1`);
  return !foreign;
}

// The kept conversation a session's next attempt goes on in: its own, or
// else that of the session it continues.
export async function keptConversation(tx: Tx, session: SessionRow) {
  const kept = async (of: SessionRow) => {
    const [row] = await tx
      .select({ inputSequence: s.sessionConversation.inputSequence })
      .from(s.sessionConversation)
      .where(conversationOf(of));
    return row && { of, inputSequence: row.inputSequence };
  };
  const mine = await kept(session);
  if (mine) return mine;
  if (!session.parentSessionId) return null;
  const [parent] = await tx
    .select()
    .from(s.agentSession)
    .where(
      own(s.agentSession, session.organizationId, session.parentSessionId),
    );
  const theirs = parent && (await kept(parent));
  return theirs && (await mayInherit(tx, session, parent)) ? theirs : null;
}

// Empty: nothing is kept.
export const readConversation = (db: Database, by: Machine, lease: Lease) =>
  withLease(db, by, lease, async ({ tx, session }) => {
    const of = (await keptConversation(tx, session))?.of;
    const [kept] = of
      ? await tx
          .select({ archive: s.sessionConversation.archive })
          .from(s.sessionConversation)
          .where(conversationOf(of))
      : [];
    if (!of || !kept) return Buffer.alloc(0);
    try {
      return openBytes(
        session.organizationId,
        CONVERSATION,
        of.id,
        kept.archive,
      );
    } catch {
      // Another key, and no way back. The next attempt starts from the log.
      throw invalid("What was kept cannot be opened with today's key.");
    }
  });

// ------------------------------------------------------------ the files

export const SESSION_FILE = "session.file";
// What the agent of a running session hands to people.
export const keepFile = (
  db: Database,
  by: Machine,
  lease: Lease,
  given: string,
  content: Buffer,
) =>
  withLease(db, by, lease, async ({ tx, session }): Promise<JobFile> => {
    const { organizationId } = session;
    const f = s.sessionFile;
    const mine = and(
      eq(f.organizationId, organizationId),
      eq(f.sessionId, session.id),
      isNull(f.uploadedById),
    );
    const name = fileName(given);
    const digest = createHash("sha256").update(content).digest("hex");
    const [same] = await tx
      .select({ id: f.id, name: f.name })
      .from(f)
      .where(and(mine, eq(f.name, name), eq(f.digest, digest)));
    if (same) return same;
    if (!content.length) throw invalid(`${name} is empty.`);
    if (content.length > MAX_FILE)
      throw invalid(`Hand over files up to ${MAX_FILE / 2 ** 20} MB each.`);
    const [all] = await tx
      .select({
        n: count(),
        size: sql<number>`coalesce(sum(${f.size}), 0)::int`,
      })
      .from(f)
      .where(mine);
    if (
      all!.n >= MOST_AGENT_FILES ||
      all!.size + content.length > MAX_AGENT_FILES
    )
      throw invalid(
        `A session keeps up to ${MOST_AGENT_FILES} files and ${MAX_AGENT_FILES / 2 ** 20} MB of its agent.`,
      );
    const id = crypto.randomUUID();
    await tx.insert(f).values({
      id,
      organizationId,
      sessionId: session.id,
      name,
      size: content.length,
      digest,
      content: sealBytes(organizationId, SESSION_FILE, id, content),
    });
    // A crew displays a separate transcript per member. Files belong to
    // the whole session, so show the handover in the lead's conversation.
    const lead =
      session.agentCount > 1
        ? (await membersOf(tx, session)).find((m) => m.data.kind === "lead")
        : undefined;
    const eventSequence = await appendEvents(tx, session, [
      {
        type: "status",
        memberId: lead?.memberId,
        data: {
          phase: "file",
          message: tr("The agent handed over {name}.", { name }),
          fileId: id,
          name,
          size: content.length,
          path: filePath(session.id, id),
        },
      },
    ]);
    await projectSession(
      tx,
      await updateSession(tx, session, { eventSequence }),
    );
    return { id, name };
  });

export const openFile = (
  organizationId: string,
  file: { id: string; content: Buffer },
) => openBytes(organizationId, SESSION_FILE, file.id, file.content);

// For the machine that runs the session.
export const fileFor = (db: Database, by: Machine, lease: Lease, id: string) =>
  withLease(db, by, lease, async ({ tx, session }) => {
    // What a session continues is quoted to it, with the files people gave.
    const [found] = await tx
      .select({ id: s.sessionFile.id, content: s.sessionFile.content })
      .from(s.sessionFile)
      .where(
        and(
          own(s.sessionFile, session.organizationId, id),
          sql`${s.sessionFile.sessionId} in (${chainOf(session)})`,
        ),
      );
    if (!found) throw invalid("This session has no such file.");
    return openFile(session.organizationId, found);
  });

// What every commit of an attempt says it came from.
export const trailers = (facts: Record<string, string | null | undefined>) =>
  Object.entries(facts).flatMap(([name, value]) =>
    value ? [`${name}: ${value.replace(/\s+/g, " ").trim()}`] : [],
  );
