import {
  and,
  desc,
  eq,
  gt,
  isNotNull,
  isNull,
  like,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { getDomain } from "tldts";
import type { Principal } from "@lictory/core/capabilities/core";
import * as s from "@lictory/core/db/schema";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import { DomainError } from "@lictory/core/domain/errors";
import { agentsMayWork, requirePart } from "@lictory/core/domain/parts";
import {
  authorize as membership,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import {
  hash,
  liveOf,
  newSecret,
  own,
} from "@lictory/core/factory/machines/base";
import { addInput, canSteer } from "@lictory/core/factory/sessions";
import {
  appendEvents,
  factoryWrite,
  lockSession,
  projectSession,
  sharedLock,
  updateSession,
} from "@lictory/core/factory/store";
import { requireOwnCredential } from "@lictory/core/gateway/connections";
import { platformUrl } from "@lictory/core/lib/auth-base-url";
import { env } from "@lictory/core/lib/env";

export type Installation = { db: Database; platform: string; domain?: string };
export const installation = (db: Database): Installation => ({
  db,
  platform: platformUrl(),
  domain: env("WORKSPACE_DOMAIN"),
});
export type Person = {
  organizationId: string;
  userId: string;
  loginId: string;
};
export type Target = Person & { sessionId: string };
export const refused = () =>
  new DomainError("forbidden", "Open the workspace again from the session.");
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

export const sessionHostId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function origin(
  { platform, domain }: Pick<Installation, "platform" | "domain">,
  sessionId: string,
) {
  if (!domain)
    throw new DomainError(
      "unavailable",
      "Live workspaces need a separate domain on this installation.",
    );
  const workspace = new URL(platform);
  // A sibling of the platform can evict or set its cookies. Draw the same site
  // boundary that browsers do, including shared hosting domains.
  const site = getDomain(workspace.hostname, { allowPrivateDomains: true });
  if (
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(domain) ||
    (workspace.hostname === domain && domain !== "localhost") ||
    workspace.hostname.endsWith("." + domain) ||
    (site &&
      site === getDomain("workspace." + domain, { allowPrivateDomains: true }))
  )
    throw new DomainError(
      "unavailable",
      "Choose a workspace domain outside Lictory’s own site.",
    );
  if (!sessionHostId.test(sessionId)) throw refused();
  workspace.hostname = sessionId + "." + domain;
  if (workspace.hostname !== sessionId + "." + domain) throw refused();
  return workspace.origin;
}

export async function live(tx: Tx, target: Target) {
  const { organizationId, sessionId, userId } = target;
  await signedIn(tx, target);
  const a = s.sessionAttempt;
  const [row] = await tx
    .select({ session: s.agentSession, agent: s.agent })
    .from(s.agentSession)
    .innerJoin(s.agent, own(s.agent, organizationId, s.agentSession.agentId))
    .where(
      and(
        own(s.agentSession, organizationId, sessionId),
        agentsMayWork(organizationId),
      ),
    );
  if (!row) throw refused();
  const { session, agent } = row;
  if (!canSteer(session, agent, userId))
    throw new DomainError(
      "forbidden",
      "Only the person who started the session or the agent’s owner can open its workspace.",
    );
  if (session.readOnly)
    throw new DomainError(
      "forbidden",
      "Review sessions have no live workspace.",
    );
  await requireOwnCredential(tx, session, userId);
  const [held] = await tx
    .select({ attemptId: a.id, runnerId: a.runnerId, leaseHash: a.leaseHash })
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
      "Open the workspace while the session is running on a machine.",
    );
  return { ...held, generation: session.generation };
}

export async function sessionWorkspace(hub: Installation, target: Target) {
  let configured = false;
  try {
    origin(hub, target.sessionId);
    configured = true;
    return await factoryWrite(hub.db, target.organizationId, async (tx) => {
      const { attemptId } = await live(tx, target);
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
        configured,
        available: true,
        reason: null,
        keepOpen: last?.data.open === true,
        embeddable:
          hub.platform.startsWith("https:") || hub.domain === "localhost",
      };
    });
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return {
      configured,
      available: false,
      reason: error.message,
      keepOpen: false,
      embeddable: false,
    };
  }
}

export function keepOpen(hub: Installation, target: Target, open: boolean) {
  origin(hub, target.sessionId);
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
            ? "Keep the workspace open for an hour after the agent finishes."
            : "Save and close when the agent finishes.",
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

type Binding = Target & {
  generation: number;
  attemptId: string;
  leaseHash: string;
};
type Kind = "ticket" | "entry" | "browser" | "terminal";
const key = (kind: Kind, secret: string) =>
  "workspace:" + kind + ":" + hash(secret);
export async function issue(tx: Tx, kind: Kind, binding: Person) {
  const secret = newSecret("ws_");
  const id = key(kind, secret);
  if (kind === "ticket" || kind === "terminal")
    await tx
      .delete(s.verification)
      .where(
        and(
          like(s.verification.id, "workspace:%"),
          lt(s.verification.expiresAt, now),
        ),
      );
  await tx.insert(s.verification).values({
    id,
    identifier: id,
    value: JSON.stringify(binding),
    expiresAt:
      kind === "browser"
        ? sql`now()+interval '8 hours'`
        : sql`now()+interval '60 seconds'`,
  });
  return secret;
}

export async function lookup(db: Database | Tx, kind: Kind, secret: string) {
  const v = s.verification;
  const match = and(eq(v.id, key(kind, secret)), gt(v.expiresAt, now));
  const [row] =
    kind === "browser"
      ? await db.select({ value: v.value }).from(v).where(match)
      : await db.delete(v).where(match).returning({ value: v.value });
  if (!row) throw refused();
  return JSON.parse(row.value) as unknown;
}

export async function ticket(hub: Installation, target: Target) {
  const host = origin(hub, target.sessionId);
  return factoryWrite(hub.db, target.organizationId, async (tx) => {
    const binding = { ...target, ...(await live(tx, target)) };
    const secret = await issue(tx, "ticket", binding);
    return { url: host + "/_lictory/open#" + secret };
  });
}

export async function current(tx: Tx, binding: Binding) {
  const held = await live(tx, binding);
  if (
    held.attemptId !== binding.attemptId ||
    held.leaseHash !== binding.leaseHash
  )
    throw refused();
  return held;
}

export async function authorize(
  hub: Installation,
  sessionId: string,
  secret: string,
) {
  const binding = (await lookup(hub.db, "browser", secret)) as Binding;
  if (binding.sessionId !== sessionId) throw refused();
  const { runnerId } = await factoryWrite(
    hub.db,
    binding.organizationId,
    (tx) => current(tx, binding),
  );
  return { binding, runnerId };
}

// Only Lictory's own page can compare the ticket with the browser's real login.
// Consuming each secret in the transaction lets any API replica take the next step.
export function exchange(
  hub: Installation,
  sessionId: string,
  secret: string,
  kind: "ticket" | "entry",
  loginId?: string,
) {
  return hub.db.transaction(async (tx) => {
    const binding = (await lookup(tx, kind, secret)) as Binding;
    if (
      binding.sessionId !== sessionId ||
      (kind === "ticket" && binding.loginId !== loginId)
    )
      throw refused();
    await sharedLock(tx, binding.organizationId);
    await current(tx, binding);
    if (kind === "entry")
      await recordAuditEvent(tx, {
        organizationId: binding.organizationId,
        actor: { id: binding.userId },
        action: "agent_session.workspace_opened",
        target: { type: "agent_session", id: sessionId },
        detail: { attemptId: binding.attemptId },
      });
    return issue(tx, kind === "ticket" ? "entry" : "browser", binding);
  });
}

// The engine's root starts a new draft. Land on the lead's conversation.
export async function firstThread(
  hub: Installation,
  { binding }: Awaited<ReturnType<typeof authorize>>,
) {
  const m = s.sessionMember;
  const [first] = await hub.db
    .select({ id: m.memberId })
    .from(m)
    .where(
      and(
        eq(m.organizationId, binding.organizationId),
        eq(m.sessionId, binding.sessionId),
        eq(m.generation, binding.generation),
        sql`${m.data}->>'kind' in ('lead','crew')`,
      ),
    )
    .orderBy(desc(sql`${m.data}->>'kind' = 'lead'`), m.memberId)
    .limit(1);
  return first && /^[a-zA-Z0-9_:-]+$/.test(first.id) ? first.id : null;
}
