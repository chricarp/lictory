import { paths } from "@lictory/core/lib/paths";
import { and, eq, sql } from "drizzle-orm";
import { platformUrl } from "@lictory/core/lib/auth-base-url";
import * as s from "@lictory/core/db/schema";
import type { EmailBrand } from "@lictory/core/emails/components/auth-email-layout";
import { emailBrand } from "@lictory/core/branding/server";
import { loadMessages } from "@lictory/core/i18n/messages";
import { inLocale, isLocale, tr } from "@lictory/core/i18n/text";
import { sendEmail, type OutgoingEmail } from "@lictory/core/lib/mailer";
import type { Database } from "@lictory/core/domain/service";
import {
  describeNotification,
  notificationHref,
} from "@lictory/core/notifications/format";
import { notificationReadable } from "@lictory/core/notifications/service";

const MAX_ATTEMPTS = 5;
const LEASE_MS = 2 * 60_000;
// A row is only sent while this much of its lease remains, so a slow batch
// never sends after another runner may have reclaimed the row.
const SEND_MARGIN_MS = 45_000;

// Sends queued notification emails. Safe to run concurrently and repeatedly:
// rows are claimed with SKIP LOCKED plus a lease, the provider receives a
// stable idempotency key, and each outcome is recorded. Nothing is sent to
// someone who has since left the organization or archived the notification.
// Outcomes are fenced on the lease, so a runner that lost its rows cannot
// overwrite another runner's result; `signal` stops between rows and returns
// the unsent ones.
export async function dispatchNotificationEmails(
  db: Database,
  options: {
    limit?: number;
    now?: () => Date;
    send?: (email: OutgoingEmail) => Promise<void>;
    baseUrl?: string;
    signal?: AbortSignal;
  } = {},
) {
  const now = options.now ?? (() => new Date());
  const send = options.send ?? sendEmail;
  const baseUrl = (options.baseUrl ?? platformUrl()).replace(/\/$/, "");
  const at = now();
  const lease = new Date(at.getTime() + LEASE_MS);
  const claimed = await db
    .update(s.notificationEmail)
    .set({
      leaseUntil: lease,
      attempts: sql`${s.notificationEmail.attempts} + 1`,
    })
    .where(
      sql`${s.notificationEmail.notificationId} in (
        select notification_id from notification_email
        where status = 'pending' and next_attempt_at <= ${at.toISOString()}::timestamp
          and (lease_until is null or lease_until < ${at.toISOString()}::timestamp)
        order by next_attempt_at
        limit ${options.limit ?? 50}
        for update skip locked)`,
    )
    .returning();
  const outcome = { sent: 0, skipped: 0, failed: 0, retrying: 0 };
  const held = (notificationId: string) =>
    and(
      eq(s.notificationEmail.notificationId, notificationId),
      eq(s.notificationEmail.leaseUntil, lease),
    );
  // One lookup per organization in a batch.
  const brands = new Map<string, Promise<EmailBrand>>();
  const brandOf = (organizationId: string, name: string) => {
    let brand = brands.get(organizationId);
    if (!brand) {
      brand = emailBrand(db, organizationId, name, baseUrl);
      brands.set(organizationId, brand);
    }
    return brand;
  };
  for (const [index, row] of claimed.entries()) {
    if (
      options.signal?.aborted ||
      now().getTime() > lease.getTime() - SEND_MARGIN_MS
    ) {
      // Never attempted: give the rows back without spending an attempt.
      for (const rest of claimed.slice(index))
        await db
          .update(s.notificationEmail)
          .set({
            leaseUntil: null,
            attempts: sql`${s.notificationEmail.attempts} - 1`,
          })
          .where(held(rest.notificationId));
      break;
    }
    const settle = (values: Partial<typeof s.notificationEmail.$inferInsert>) =>
      db
        .update(s.notificationEmail)
        .set({ leaseUntil: null, ...values })
        .where(held(row.notificationId));
    const [n] = await db
      .select({
        notification: s.notification,
        email: s.user.email,
        emailVerified: s.user.emailVerified,
        locale: s.user.locale,
        orgId: s.organization.id,
        orgName: s.organization.name,
        orgSlug: s.organization.slug,
      })
      .from(s.notification)
      .innerJoin(s.user, eq(s.user.id, s.notification.userId))
      .innerJoin(
        s.organization,
        eq(s.organization.id, s.notification.organizationId),
      )
      .innerJoin(
        s.member,
        and(
          eq(s.member.organizationId, s.notification.organizationId),
          eq(s.member.userId, s.notification.userId),
        ),
      )
      .where(
        and(
          eq(s.notification.id, row.notificationId),
          notificationReadable(row.userId),
        ),
      );
    if (!n || n.notification.archivedAt || !n.email) {
      await settle({
        status: "skipped",
        lastError: n
          ? null
          : tr(
              "Recipient is no longer a member or can no longer read what it is about.",
            ),
      });
      outcome.skipped++;
      continue;
    }
    const actor = n.notification.actorId
      ? (
          await db
            .select({ name: s.user.name })
            .from(s.user)
            .where(eq(s.user.id, n.notification.actorId))
        )[0]?.name
      : null;
    const view = { kind: n.notification.kind, detail: n.notification.detail };
    const title =
      typeof view.detail.title === "string" ? view.detail.title : null;
    const actionUrl = `${baseUrl}${notificationHref(n.orgSlug, {
      ...view,
      teamId: n.notification.teamId,
    })}`;
    const preferencesUrl = `${baseUrl}${paths.notificationSettings(n.orgSlug)}`;
    try {
      const brand = await brandOf(n.orgId, n.orgName);
      // React and the templates load with the first email, not at boot.
      const [messages, { NotificationEmail }] = await Promise.all([
        loadMessages(isLocale(n.locale) ? n.locale : "en"),
        import("@lictory/core/emails/notification-email"),
      ]);
      await send({
        to: n.email,
        ...inLocale(messages, () => {
          const { headline, body } = describeNotification(
            view,
            actor ?? "Lictory",
          );
          return {
            subject: title ? `${headline}: ${title}` : headline,
            text: [
              headline,
              title,
              body,
              "",
              `${tr("Open")}: ${actionUrl}`,
              "",
              `${tr("Notification settings")}: ${preferencesUrl}`,
            ]
              .filter((l) => l !== null)
              .join("\n"),
            react: NotificationEmail({
              organizationName: n.orgName,
              headline,
              body,
              title,
              actionUrl,
              preferencesUrl,
              brand,
            }),
          };
        }),
        idempotencyKey: `lictory-notification-${row.notificationId}`,
      });
      await settle({ status: "sent", sentAt: now(), lastError: null });
      outcome.sent++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const final = row.attempts >= MAX_ATTEMPTS;
      await settle({
        status: final ? "failed" : "pending",
        lastError: message.slice(0, 1000),
        // 1, 2, 4, 8 minutes between attempts.
        nextAttemptAt: new Date(
          now().getTime() + 60_000 * 2 ** (row.attempts - 1),
        ),
      });
      if (final) outcome.failed++;
      else outcome.retrying++;
    }
  }
  return { ...outcome, claimed: claimed.length };
}
