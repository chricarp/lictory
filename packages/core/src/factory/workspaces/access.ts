import {
  and,
  desc,
  eq,
  gt,
  isNotNull,
  isNull,
  lt,
  like,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type { Principal } from "@lictory/core/capabilities/core";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError } from "@lictory/core/domain/errors";
import { agentsMayWork, requirePart } from "@lictory/core/domain/parts";
import { sessionReadable } from "@lictory/core/domain/project-access";
import {
  authorize as membership,
  isAdmin,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import {
  hash,
  liveOf,
  newSecret,
  own,
} from "@lictory/core/factory/machines/base";
import {
  addInput,
  canSteer,
  projectMembership,
} from "@lictory/core/factory/sessions";
import {
  appendEvents,
  factoryWrite,
  lockSession,
  projectSession,
  updateSession,
} from "@lictory/core/factory/store";
import { workspaceClient } from "@lictory/core/factory/workspaces/client";
import { requireOwnCredential } from "@lictory/core/gateway/connections";
import { platformUrl } from "@lictory/core/lib/auth-base-url";
import { tr } from "@lictory/core/i18n/text";

export type Installation = { db: Database; platform: string };
export const installation = (db: Database): Installation => ({
  db,
  platform: platformUrl(),
});
export type Person = {
  organizationId: string;
  userId: string;
  loginId: string;
};
export type Target = Person & { sessionId: string };
export const refused = () =>
  new DomainError("forbidden", tr("You can no longer open this workspace."));
const now = sql`clock_timestamp()`;

export function person(principal: Principal, organizationId: string): Person {
  if (
    principal.surface !== "web" ||
    principal.agent ||
    principal.tokenId ||
    !principal.loginId
  )
    throw refused();
  return {
    organizationId,
    userId: principal.userId,
    loginId: principal.loginId,
  };
}

export async function signedIn(tx: Tx, who: Person) {
  const { userId, organizationId, loginId } = who;
  const [login] = await tx
    .select({ id: s.session.id })
    .from(s.session)
    .where(
      and(
        eq(s.session.id, loginId),
        eq(s.session.userId, userId),
        gt(s.session.expiresAt, now),
      ),
    );
  if (!login) throw refused();
  await requirePart(tx, organizationId, "factory");
  return membership(tx, userId, organizationId);
}

export async function live(tx: Tx, target: Target) {
  const { organizationId, sessionId, userId } = target;
  const member = await signedIn(tx, target);
  const a = s.sessionAttempt;
  const [row] = await tx
    .select({ session: s.agentSession, agent: s.agent })
    .from(s.agentSession)
    .innerJoin(s.agent, own(s.agent, organizationId, s.agentSession.agentId))
    .where(
      and(
        own(s.agentSession, organizationId, sessionId),
        sessionReadable(userId),
        agentsMayWork(organizationId),
      ),
    );
  if (!row) throw refused();
  const { session, agent } = row;
  if (!(await canSteer(tx, session, agent, member)))
    throw new DomainError(
      "forbidden",
      session.projectId
        ? tr(
            "Only the members of this session’s project can open its workspace.",
          )
        : tr(
            "Only the person who started the session or the agent’s owner can open its workspace.",
          ),
    );
  if (session.readOnly)
    throw new DomainError(
      "forbidden",
      tr("Review sessions have no live workspace."),
    );
  await requireOwnCredential(tx, session, userId);
  const [held] = await tx
    .select({
      attemptId: a.id,
      runnerId: a.runnerId,
      leaseHash: a.leaseHash,
      report: s.runner.report,
    })
    .from(a)
    .innerJoin(s.runner, own(s.runner, organizationId, a.runnerId))
    .where(
      and(
        liveOf(session),
        eq(a.generation, session.generation),
        isNotNull(a.startedAt),
        eq(a.stopping, false),
        ne(a.reason, "publish"),
        gt(a.leaseExpiresAt, now),
        or(gt(a.deadline, now), isNotNull(a.clockStoppedAt)),
        isNull(s.runner.revokedAt),
        ne(s.runner.state, "quarantined"),
      ),
    );
  if (!held)
    throw new DomainError(
      "conflict",
      tr("Open the workspace while the session is running on a machine."),
    );
  const { report, ...attempt } = held;
  const mine = await projectMembership(tx, session, userId);
  return {
    ...attempt,
    generation: session.generation,
    engineVersion: report?.engineVersion ?? null,
    terminal:
      isAdmin(member) || mine?.role === "admin" || !!mine?.terminalAccess,
  };
}

/** The page comes from Lictory and the data from the machine, so both have to be of one version. */
export function requireClient(engineVersion: string | null) {
  const client = workspaceClient();
  if (!client)
    throw new DomainError(
      "unavailable",
      tr(
        "This installation was built without the workspace. Install a released version of Lictory.",
      ),
    );
  if (client.version !== engineVersion)
    throw new DomainError(
      "conflict",
      tr("Update this machine to open the workspace."),
    );
  return client;
}

export async function sessionWorkspace(hub: Installation, target: Target) {
  try {
    return await factoryWrite(hub.db, target.organizationId, async (tx) => {
      const { attemptId, engineVersion } = await live(tx, target);
      requireClient(engineVersion);
      const i = s.agentSessionInput;
      const [last] = await tx
        .select({ data: i.data })
        .from(i)
        .where(
          and(
            eq(i.organizationId, target.organizationId),
            eq(i.sessionId, target.sessionId),
            eq(i.kind, "keep_open"),
            sql`${i.data}->>'attemptId' = ${attemptId}`,
          ),
        )
        .orderBy(desc(i.sequence))
        .limit(1);
      return {
        available: true,
        reason: null,
        keepOpen: last?.data.open === true,
      };
    });
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return { available: false, reason: error.message, keepOpen: false };
  }
}

export function keepOpen(hub: Installation, target: Target, open: boolean) {
  return factoryWrite(hub.db, target.organizationId, async (tx) => {
    const row = await lockSession(tx, target.organizationId, target.sessionId);
    if (!row) throw refused();
    const { attemptId } = await live(tx, target);
    const inputSequence = await addInput(
      tx,
      row,
      "keep_open",
      { open, attemptId },
      target.userId,
    );
    const eventSequence = await appendEvents(tx, row, [
      {
        type: "status",
        data: {
          phase: "workspace",
          authorId: target.userId,
          message: open
            ? tr(
                "Keep the workspace open for an hour after the agent finishes.",
              )
            : tr("Save and close when the agent finishes."),
        },
      },
    ]);
    await projectSession(
      tx,
      await updateSession(tx, row, { inputSequence, eventSequence }),
    );
    return { keepOpen: open };
  });
}

// One-use proofs that a person opened a terminal from a page of their own.
const key = (secret: string) => "workspace:terminal:" + hash(secret);
export async function issue(tx: Tx, binding: Person) {
  const secret = newSecret("ws_");
  const id = key(secret);
  const v = s.verification;
  await tx
    .delete(v)
    .where(and(like(v.id, "workspace:%"), lt(v.expiresAt, now)));
  await tx.insert(v).values({
    id,
    identifier: id,
    value: JSON.stringify(binding),
    expiresAt: sql`now()+interval '60 seconds'`,
  });
  return secret;
}

export async function redeem(tx: Tx, secret: string) {
  const v = s.verification;
  const [row] = await tx
    .delete(v)
    .where(and(eq(v.id, key(secret)), gt(v.expiresAt, now)))
    .returning({ value: v.value });
  if (!row) throw refused();
  return JSON.parse(row.value) as unknown;
}

/** What one person has open: this attempt of the session, with or without its terminal. */
export type Access = Target & Awaited<ReturnType<typeof live>>;

export const same = (
  a: Access,
  b: Pick<Access, "attemptId" | "leaseHash" | "terminal">,
) =>
  a.attemptId === b.attemptId &&
  a.leaseHash === b.leaseHash &&
  a.terminal === b.terminal;

export async function current(tx: Tx, access: Access) {
  if (!same(access, await live(tx, access))) throw refused();
}

/** The session names its organization, and only a member of it gets an answer. */
export async function authorize(
  hub: Installation,
  sessionId: string,
  { id: loginId, userId }: { id: string; userId: string },
): Promise<Access> {
  const [found] = await hub.db
    .select({ organizationId: s.agentSession.organizationId })
    .from(s.agentSession)
    .innerJoin(
      s.member,
      and(
        eq(s.member.organizationId, s.agentSession.organizationId),
        eq(s.member.userId, userId),
      ),
    )
    .where(eq(s.agentSession.id, sessionId))
    .limit(1);
  if (!found) throw refused();
  const target = { ...found, sessionId, userId, loginId };
  return factoryWrite(hub.db, found.organizationId, async (tx) => ({
    ...target,
    ...(await live(tx, target)),
  }));
}

export function recordOpened(hub: Installation, access: Access) {
  const { organizationId, sessionId, userId, attemptId, terminal } = access;
  return factoryWrite(hub.db, organizationId, async (tx) => {
    await current(tx, access);
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: userId },
      action: "agent_session.workspace_opened",
      target: { type: "agent_session", id: sessionId },
      detail: { attemptId, terminal },
    });
  });
}
