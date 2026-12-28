import {
  and,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { z } from "zod";
import type { Part } from "@lictory/core/contracts/parts";
import * as s from "@lictory/core/db/schema";
import { assertOrganizationAccess } from "@lictory/core/domain/organization-access";
import { DomainError } from "@lictory/core/domain/errors";
import { partOn } from "@lictory/core/domain/part-filter";
import { projectReadable } from "@lictory/core/domain/project-access";
import type { Database } from "@lictory/core/domain/service";
import {
  isNotificationKind,
  notificationKindList,
  partOfKind,
  waitingKinds,
} from "@lictory/core/notifications/catalog";
import { tr } from "@lictory/core/i18n/text";
import { toldReadable } from "@lictory/core/notifications/readable";

const kind = z
  .string()
  .refine(
    isNotificationKind,
    `Unknown notification kind. Allowed kinds: ${notificationKindList.join(", ")}.`,
  )
  .describe(`One of: ${notificationKindList.join(", ")}.`);

export const notificationQuerySchema = z.object({
  organizationId: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
  teamId: z.string().min(1).optional(),
  kinds: z
    .array(kind)
    .optional()
    .describe("Only notifications of these kinds."),
  status: z
    .enum(["unread", "all", "archived"])
    .default("all")
    .describe("unread, all (default, not archived) or archived."),
  // Opaque: `${createdAt ISO}|${id}` of the last row seen.
  before: z
    .string()
    .optional()
    .describe(
      "Page cursor: the last notification's `${createdAt}|${id}` from the previous page.",
    ),
  limit: z.number().int().min(1).max(100).default(50),
});

export const notificationActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("markRead"),
    ids: z
      .array(z.string().min(1))
      .max(500)
      .optional()
      .describe(
        "Notification ids (listNotifications); omitted: every unread notification.",
      ),
    // Without ids: every unread notification, optionally in one organization.
    organizationId: z.string().min(1).optional(),
    read: z
      .boolean()
      .default(true)
      .describe("true (default) marks them read; false marks them unread."),
  }),
  z.object({
    action: z.literal("archive"),
    ids: z
      .array(z.string().min(1))
      .min(1)
      .max(500)
      .describe("Notification ids (listNotifications)."),
    archived: z
      .boolean()
      .default(true)
      .describe("true (default) archives them; false unarchives them."),
  }),
  z.object({
    action: z.literal("setPreferences"),
    organizationId: z.string().min(1),
    scope: z
      .enum(["organization", "project", "team"])
      .describe("Where the rules apply: organization, project or team."),
    scopeId: z
      .string()
      .min(1)
      .describe(
        "The organization (id or slug), project or team id the scope names.",
      ),
    rules: z
      .array(
        z.union([
          z.object({ kind, inApp: z.boolean(), email: z.boolean() }),
          // Removes the rule so the broader scope (or default) applies again.
          z.object({ kind, reset: z.literal(true) }),
        ]),
      )
      .min(1)
      .max(notificationKindList.length)
      .describe(
        "Per notification kind: { kind, inApp, email }, or { kind, reset: true } to fall back to the broader scope.",
      ),
  }),
  z.object({
    action: z.literal("resetScope"),
    organizationId: z.string().min(1),
    scope: z
      .enum(["organization", "project", "team"])
      .describe("organization, project or team."),
    scopeId: z
      .string()
      .min(1)
      .describe(
        "The organization (id or slug), project or team id the scope names.",
      ),
  }),
  z.object({
    action: z.literal("watch"),
    organizationId: z.string().min(1),
    workItemId: z.string().min(1),
    // null clears the explicit choice and falls back to involvement.
    watching: z
      .boolean()
      .nullable()
      .describe(
        "true watches, false unwatches; null returns to following your involvement.",
      ),
  }),
]);
export type NotificationQuery = z.input<typeof notificationQuerySchema>;
export type NotificationAction = z.input<typeof notificationActionSchema>;

export type NotificationItem = {
  id: string;
  organizationId: string;
  organizationSlug: string;
  organizationName: string;
  kind: string;
  actorId: string | null;
  actorName: string | null;
  projectId: string | null;
  teamId: string | null;
  workItemId: string | null;
  detail: Record<string, unknown>;
  readAt: string | null;
  archivedAt: string | null;
  createdAt: string;
};

// A notification is read only while its recipient may still read what it is
// about: its project, space, channel, session and whatever else it names
// (`toldReadable`). Those of a part of Lictory the organization has off stay
// hidden until it is on again.
const partKinds = (part: Part) =>
  sql.join(
    notificationKindList
      .filter((kind) => partOfKind(kind) === part)
      .map((kind) => sql`${kind}`),
    sql`, `,
  );
export const notificationReadable = (userId: string) => sql`${toldReadable(
  userId,
  s.notification,
)}
  and (${s.notification.kind} not in (${partKinds("work")})
    or ${partOn(s.notification.organizationId, "work")})
  and (${s.notification.kind} not in (${partKinds("factory")})
    or ${partOn(s.notification.organizationId, "factory")})`;

// A review request asks nothing any more once the review was decided or
// withdrawn, or its item or change no longer waits for one: it reads as
// read, as the entry left Waiting on you. Derived from the review itself, so
// a decision that beats the fan-out counts too.
const detailId = (key: string) =>
  sql`${s.notification.detail}->>${sql.raw(`'${key}'`)}`;
const requestOver = sql<boolean>`(case ${s.notification.kind}
  when 'review_requested' then exists (
    select 1 from ${s.review} r
    where r.organization_id = ${s.notification.organizationId}
      and r.id = ${detailId("reviewId")}
      and (r.status not in ('requested', 'in_progress') or not exists (
        select 1 from ${s.review} o
        where o.organization_id = r.organization_id
          and o.work_item_id = r.work_item_id
          and o.responsibility = r.responsibility
          and o.status in ('requested', 'in_progress')
          and o.revision_id = (
            select v.id from ${s.specificationRevision} v
            where v.organization_id = o.organization_id
              and v.work_item_id = o.work_item_id
            order by v.number desc limit 1))))
  when 'pull_request_review_requested' then exists (
    select 1 from ${s.specificationPullRequest} p
    where p.organization_id = ${s.notification.organizationId}
      and p.id = ${detailId("pullRequestId")}
      and (p.status = 'merged' or p.deleted_at is not null or exists (
        select 1 from ${s.pullRequestReview} r
        join ${s.discipline} d
          on d.organization_id = r.organization_id and d.id = r.discipline_id
        where r.organization_id = p.organization_id
          and r.pull_request_id = p.id
          and r.decision is not null
          and d.name = ${detailId("responsibility")})))
  when 'suggestion_review_requested' then exists (
    select 1 from ${s.suggestion} x
    where x.organization_id = ${s.notification.organizationId}
      and x.id = ${detailId("suggestionId")}
      and (x.status in ('merged', 'closed') or exists (
        select 1 from ${s.suggestionDecision} d
        where d.organization_id = x.organization_id
          and d.suggestion_id = x.id
          and d.reviewer_id = ${s.notification.userId}
          and d.superseded_at is null) or not exists (
        select 1 from ${s.suggestionReviewer} r
        where r.organization_id = x.organization_id
          and r.suggestion_id = x.id
          and r.user_id = ${s.notification.userId}
          and r.withdrawn_at is null)))
  when 'page_review_requested' then exists (
    select 1 from ${s.pagePullRequest} p
    where p.organization_id = ${s.notification.organizationId}
      and p.id = ${detailId("pullRequestId")}
      and (p.status = 'merged' or p.deleted_at is not null or exists (
        select 1 from ${s.pagePullRequestReview} r
        where r.organization_id = p.organization_id
          and r.pull_request_id = p.id
          and r.reviewer_id = ${s.notification.userId}
          and r.stale_at is null
          and r.withdrawn_at is null) or not exists (
        select 1 from ${s.pagePullRequestReviewer} asked
        where asked.organization_id = p.organization_id
          and asked.pull_request_id = p.id
          and asked.user_id = ${s.notification.userId})))
  else false end)`;
const unreadNow = sql`${s.notification.readAt} is null and not ${requestOver}`;

// Every read and write is scoped to the authenticated user and, through the
// member join, to organizations they still belong to.
export function createNotificationService(db: Database) {
  async function requireMember(userId: string, organizationId: string) {
    const [m] = await db
      .select({ id: s.member.id })
      .from(s.member)
      .where(
        and(
          eq(s.member.organizationId, organizationId),
          eq(s.member.userId, userId),
        ),
      );
    if (!m)
      throw new DomainError(
        "forbidden",
        tr("You are not a member of this organization."),
      );
    await assertOrganizationAccess(db, userId, organizationId);
  }
  const memberOf = and(
    eq(s.member.organizationId, s.notification.organizationId),
    eq(s.member.userId, s.notification.userId),
  );
  return {
    async list(userId: string, input: NotificationQuery) {
      const q = notificationQuerySchema.parse(input);
      const where: (SQL | undefined)[] = [
        eq(s.notification.userId, userId),
        notificationReadable(userId),
      ];
      if (q.organizationId)
        where.push(eq(s.notification.organizationId, q.organizationId));
      if (q.projectId) where.push(eq(s.notification.projectId, q.projectId));
      if (q.teamId) where.push(eq(s.notification.teamId, q.teamId));
      // Asked-for kinds are listed as asked; otherwise the Waiting-on-you kinds stay
      // in Waiting on you (`waitingKinds`).
      if (q.kinds?.length) where.push(inArray(s.notification.kind, q.kinds));
      else where.push(notInArray(s.notification.kind, [...waitingKinds]));
      if (q.status === "archived")
        where.push(sql`${s.notification.archivedAt} is not null`);
      else where.push(isNull(s.notification.archivedAt));
      if (q.status === "unread") where.push(unreadNow);
      if (q.before) {
        const [at, id] = q.before.split("|");
        const date = new Date(at ?? "");
        if (id && !Number.isNaN(date.getTime()))
          where.push(
            or(
              lt(s.notification.createdAt, date),
              and(
                eq(s.notification.createdAt, date),
                lt(s.notification.id, id),
              ),
            ),
          );
      }
      const rows = await db
        .select({
          n: s.notification,
          over: requestOver,
          orgSlug: s.organization.slug,
          orgName: s.organization.name,
          actorName: s.user.name,
        })
        .from(s.notification)
        .innerJoin(s.member, memberOf)
        .innerJoin(
          s.organization,
          eq(s.organization.id, s.notification.organizationId),
        )
        .leftJoin(s.user, eq(s.user.id, s.notification.actorId))
        .where(and(...where))
        .orderBy(desc(s.notification.createdAt), desc(s.notification.id))
        .limit(q.limit + 1);
      const page = rows.slice(0, q.limit);
      const items: NotificationItem[] = page.map(
        ({ n, over, orgSlug, orgName, actorName }) => ({
          id: n.id,
          organizationId: n.organizationId,
          organizationSlug: orgSlug,
          organizationName: orgName,
          kind: n.kind,
          actorId: n.actorId,
          actorName,
          projectId: n.projectId,
          teamId: n.teamId,
          workItemId: n.workItemId,
          detail: n.detail,
          readAt:
            (n.readAt ?? (over ? n.createdAt : null))?.toISOString() ?? null,
          archivedAt: n.archivedAt?.toISOString() ?? null,
          createdAt: n.createdAt.toISOString(),
        }),
      );
      const last = page.at(-1);
      return {
        items,
        next:
          rows.length > q.limit && last
            ? `${last.n.createdAt.toISOString()}|${last.n.id}`
            : null,
        unread: await this.unread(userId),
      };
    },
    // Unread counts per organization, for badges. Waiting-on-you kinds are counted
    // by Waiting on you, from live state, not here.
    async unread(userId: string) {
      const rows = await db
        .select({
          organizationId: s.notification.organizationId,
          count: sql<number>`count(*)::int`,
        })
        .from(s.notification)
        .innerJoin(s.member, memberOf)
        .where(
          and(
            eq(s.notification.userId, userId),
            unreadNow,
            isNull(s.notification.archivedAt),
            notInArray(s.notification.kind, [...waitingKinds]),
            notificationReadable(userId),
          ),
        )
        .groupBy(s.notification.organizationId);
      return Object.fromEntries(rows.map((r) => [r.organizationId, r.count]));
    },
    async preferences(userId: string, organizationId: string) {
      await requireMember(userId, organizationId);
      const rules = await db
        .select({
          scope: s.notificationPreference.scope,
          scopeId: s.notificationPreference.scopeId,
          kind: s.notificationPreference.kind,
          inApp: s.notificationPreference.inApp,
          email: s.notificationPreference.email,
        })
        .from(s.notificationPreference)
        .where(
          and(
            eq(s.notificationPreference.userId, userId),
            eq(s.notificationPreference.organizationId, organizationId),
            scopeReadable(userId, organizationId),
          ),
        );
      return { rules: rules.filter((r) => isNotificationKind(r.kind)) };
    },
    async watching(userId: string, organizationId: string, workItemId: string) {
      await requireMember(userId, organizationId);
      const [item] = await db
        .select({
          id: s.workItem.id,
          createdById: s.workItem.createdById,
          assigneeId: s.workItem.assigneeId,
        })
        .from(s.workItem)
        .where(
          and(
            eq(s.workItem.organizationId, organizationId),
            eq(s.workItem.id, workItemId),
            projectReadable(userId, organizationId, s.workItem.projectId),
          ),
        );
      if (!item)
        throw new DomainError(
          "not_found",
          tr("This work item is unavailable."),
        );
      const [row] = await db
        .select({ watching: s.workItemWatcher.watching })
        .from(s.workItemWatcher)
        .where(
          and(
            eq(s.workItemWatcher.organizationId, organizationId),
            eq(s.workItemWatcher.workItemId, workItemId),
            eq(s.workItemWatcher.userId, userId),
          ),
        );
      const [assigned, suggested, requested] = await Promise.all([
        db
          .select({ id: s.reviewAssignment.id })
          .from(s.reviewAssignment)
          .innerJoin(s.review, eq(s.review.id, s.reviewAssignment.reviewId))
          .where(
            and(
              eq(s.review.organizationId, organizationId),
              eq(s.review.workItemId, workItemId),
              eq(s.reviewAssignment.userId, userId),
              isNull(s.reviewAssignment.withdrawnAt),
            ),
          )
          .limit(1),
        db
          .select({ id: s.suggestionReviewer.id })
          .from(s.suggestionReviewer)
          .where(
            and(
              eq(s.suggestionReviewer.organizationId, organizationId),
              eq(s.suggestionReviewer.workItemId, workItemId),
              eq(s.suggestionReviewer.userId, userId),
              isNull(s.suggestionReviewer.withdrawnAt),
            ),
          )
          .limit(1),
        db
          .select({ id: s.pullRequestReview.id })
          .from(s.pullRequestReview)
          .where(
            and(
              eq(s.pullRequestReview.organizationId, organizationId),
              eq(s.pullRequestReview.workItemId, workItemId),
              eq(s.pullRequestReview.userId, userId),
            ),
          )
          .limit(1),
      ]);
      const reasons: ("explicit" | "author" | "assignee" | "reviewer")[] = [];
      if (row?.watching) reasons.push("explicit");
      if (item.createdById === userId) reasons.push("author");
      if (item.assigneeId === userId) reasons.push("assignee");
      if (assigned.length || suggested.length || requested.length)
        reasons.push("reviewer");
      return { watching: row?.watching ?? null, reasons };
    },
    async act(userId: string, input: NotificationAction) {
      const a = notificationActionSchema.parse(input);
      switch (a.action) {
        case "markRead": {
          const where = [
            eq(s.notification.userId, userId),
            notificationReadable(userId),
          ];
          if (a.ids) where.push(inArray(s.notification.id, a.ids));
          else where.push(isNull(s.notification.readAt));
          if (a.organizationId)
            where.push(eq(s.notification.organizationId, a.organizationId));
          const read = await db
            .update(s.notification)
            .set({ readAt: a.read ? new Date() : null })
            .where(and(...where))
            .returning({ id: s.notification.id });
          return { ok: true, affected: read.length };
        }
        case "archive": {
          const archived = await db
            .update(s.notification)
            .set(
              a.archived
                ? {
                    archivedAt: new Date(),
                    readAt: sql`coalesce(${s.notification.readAt}, now())`,
                  }
                : { archivedAt: null },
            )
            .where(
              and(
                eq(s.notification.userId, userId),
                inArray(s.notification.id, a.ids),
                notificationReadable(userId),
              ),
            )
            .returning({ id: s.notification.id });
          return { ok: true, affected: archived.length };
        }
        case "setPreferences":
        case "resetScope": {
          await requireMember(userId, a.organizationId);
          await requireScope(db, userId, a.organizationId, a.scope, a.scopeId);
          const key = and(
            eq(s.notificationPreference.userId, userId),
            eq(s.notificationPreference.organizationId, a.organizationId),
            eq(s.notificationPreference.scope, a.scope),
            eq(s.notificationPreference.scopeId, a.scopeId),
          );
          await db.transaction(async (tx) => {
            if (a.action === "resetScope") {
              await tx.delete(s.notificationPreference).where(key);
              return;
            }
            for (const rule of a.rules) {
              if ("reset" in rule) {
                await tx
                  .delete(s.notificationPreference)
                  .where(
                    and(key, eq(s.notificationPreference.kind, rule.kind)),
                  );
                continue;
              }
              await tx
                .insert(s.notificationPreference)
                .values({
                  userId,
                  organizationId: a.organizationId,
                  scope: a.scope,
                  scopeId: a.scopeId,
                  kind: rule.kind,
                  inApp: rule.inApp,
                  email: rule.inApp && rule.email,
                })
                .onConflictDoUpdate({
                  target: [
                    s.notificationPreference.userId,
                    s.notificationPreference.organizationId,
                    s.notificationPreference.scope,
                    s.notificationPreference.scopeId,
                    s.notificationPreference.kind,
                  ],
                  set: { inApp: rule.inApp, email: rule.inApp && rule.email },
                });
            }
          });
          return this.preferences(userId, a.organizationId);
        }
        case "watch": {
          await requireMember(userId, a.organizationId);
          const [item] = await db
            .select({ id: s.workItem.id })
            .from(s.workItem)
            .where(
              and(
                eq(s.workItem.organizationId, a.organizationId),
                eq(s.workItem.id, a.workItemId),
                projectReadable(userId, a.organizationId, s.workItem.projectId),
              ),
            );
          if (!item)
            throw new DomainError("not_found", tr("This item is unavailable."));
          const key = and(
            eq(s.workItemWatcher.organizationId, a.organizationId),
            eq(s.workItemWatcher.workItemId, a.workItemId),
            eq(s.workItemWatcher.userId, userId),
          );
          if (a.watching === null)
            await db.delete(s.workItemWatcher).where(key);
          else
            await db
              .insert(s.workItemWatcher)
              .values({
                organizationId: a.organizationId,
                workItemId: a.workItemId,
                userId,
                watching: a.watching,
              })
              .onConflictDoUpdate({
                target: [
                  s.workItemWatcher.organizationId,
                  s.workItemWatcher.workItemId,
                  s.workItemWatcher.userId,
                ],
                set: { watching: a.watching },
              });
          return { watching: a.watching };
        }
      }
    },
  };
}

// A rule for a project the person no longer reads, or one of its teams, is
// kept for their return but not told.
const scopeReadable = (userId: string, organizationId: string) =>
  or(
    eq(s.notificationPreference.scope, "organization"),
    and(
      eq(s.notificationPreference.scope, "project"),
      projectReadable(userId, organizationId, s.notificationPreference.scopeId),
    ),
    and(
      eq(s.notificationPreference.scope, "team"),
      sql`exists (select 1 from ${s.team}
        where ${s.team.organizationId} = ${organizationId}
          and ${s.team.id} = ${s.notificationPreference.scopeId}
          and ${projectReadable(userId, organizationId, s.team.projectId)})`,
    ),
  );

async function requireScope(
  db: Database,
  userId: string,
  organizationId: string,
  scope: "organization" | "project" | "team",
  scopeId: string,
) {
  const exists =
    scope === "organization"
      ? scopeId === organizationId
      : scope === "project"
        ? (
            await db
              .select({ id: s.project.id })
              .from(s.project)
              .where(
                and(
                  eq(s.project.organizationId, organizationId),
                  eq(s.project.id, scopeId),
                  projectReadable(userId, organizationId, s.project.id),
                ),
              )
          ).length > 0
        : (
            await db
              .select({ id: s.team.id })
              .from(s.team)
              .where(
                and(
                  eq(s.team.organizationId, organizationId),
                  eq(s.team.id, scopeId),
                  projectReadable(userId, organizationId, s.team.projectId),
                ),
              )
          ).length > 0;
  if (!exists)
    throw new DomainError(
      "not_found",
      scope === "organization"
        ? tr("That organization is unavailable.")
        : scope === "project"
          ? tr("That project is unavailable.")
          : tr("That team is unavailable."),
    );
}
