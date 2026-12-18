// The instance audit trail and the error instance administration reports,
// apart from domain/instance-admin.ts so that a module that only records an
// instance action (the AI settings, which the worker also loads) does not
// load Better Auth and build its instance.
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import * as s from "@lictory/core/db/schema";

type Database = PostgresJsDatabase<typeof s>;

export type InstanceActor = {
  // Null when the server CLI acted.
  user: { id: string; name: string; email: string } | null;
  via: "web" | "cli";
};

export class InstanceAdminError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: 400 | 401 | 403 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

export const instanceAuditActions = {
  "instance.set_up": "Set up the installation's first administrator",
  "user.created": "Created an account",
  "user.deactivated": "Deactivated an account",
  "user.reactivated": "Reactivated an account",
  "user.deleted": "Deleted their account",
  "user.password_set": "Set an account's password",
  "user.password_reset_sent": "Sent a password reset link",
  "instance_admin.granted": "Made an instance administrator",
  "instance_admin.revoked": "Removed an instance administrator",
  "organization.created": "Created an organization",
  "organization.member_added": "Added someone to an organization",
  "organization.deletion_scheduled": "Scheduled an organization's deletion",
  "organization.deletion_cancelled": "Cancelled an organization's deletion",
  "organization.deleted": "Deleted an organization",
  "ai.configured": "Changed the AI provider settings",
} as const;
export type InstanceAuditAction = keyof typeof instanceAuditActions;

export async function recordInstanceAudit(
  db: Database,
  actor: InstanceActor,
  action: InstanceAuditAction,
  target: { type: string; id: string; label: string } | null,
  detail: Record<string, unknown> = {},
) {
  await db.insert(s.instanceAuditEvent).values({
    actorId: actor.user?.id ?? null,
    actorName: actor.user?.name ?? null,
    actorEmail: actor.user?.email ?? null,
    via: actor.via,
    action,
    targetType: target?.type ?? null,
    targetId: target?.id ?? null,
    targetLabel: target?.label ?? null,
    detail,
  });
}
