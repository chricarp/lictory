import { and, eq, or, sql } from "drizzle-orm";
import { anyOf } from "@lictory/core/db/any-of";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import { rowReadable } from "@lictory/core/domain/project-access";
import type { Database, Tx } from "@lictory/core/domain/service";
import { tr } from "@lictory/core/i18n/text";

// Who may do what in a channel (docs/internals/channels.md#access). The same
// rules back the synced queries (packages/zero/src/queries.ts), the
// conversation writer, channel commands, files and notifications:
//
// - read: a public channel, by any organization member; a private or direct
//   one, by its members only. Non-members of a private channel cannot tell
//   it exists: every refusal reads "not found". One homed in a members-only
//   project, of any kind, is read by that project's members at most
//   (docs/internals/project-access.md).
// - post, reply: members of an active (unarchived) channel.
// - react: anyone who reads an active channel.
// - manage (rename, topic, archive, add or remove members): members of a
//   public or private channel, and organization administrators. Direct
//   conversations have fixed members and are never renamed or archived.
//
// Membership in the organization (with its two-factor and deletion locks)
// is checked separately by `authorize`, inside the same transaction.

export type ChannelRow = typeof s.channel.$inferSelect;
type ChannelMemberRow = typeof s.channelMember.$inferSelect;

export type ChannelAccess = {
  channel: ChannelRow;
  member: ChannelMemberRow | undefined;
  canRead: boolean;
  canPost: boolean;
  canReact: boolean;
  canManage: boolean;
};

function channelAccessOf(
  channel: ChannelRow,
  member: ChannelMemberRow | undefined,
  admin: boolean,
): ChannelAccess {
  const canRead = channel.kind === "public" || member !== undefined;
  const active = !channel.archivedAt;
  return {
    channel,
    member,
    canRead,
    canPost: active && member !== undefined,
    canReact: active && canRead,
    // Administrators manage public channels; a private channel is managed
    // by its members (administrators who are not members cannot read it).
    canManage:
      channel.kind !== "direct" && canRead && (member !== undefined || admin),
  };
}

const channelNotFound = () =>
  new DomainError("not_found", tr("This channel is unavailable."));

/** Loads a channel with the person's membership, or refuses as not found. */
export async function readChannelAccess(
  tx: Tx | Database,
  organizationId: string,
  userId: string,
  channelId: string,
  admin: boolean,
  options: { forUpdate?: boolean } = {},
): Promise<ChannelAccess> {
  const query = tx
    .select()
    .from(s.channel)
    .where(
      and(
        eq(s.channel.organizationId, organizationId),
        eq(s.channel.id, channelId),
        rowReadable(userId, organizationId, s.channel.projectId),
      ),
    );
  const [channel] = options.forUpdate ? await query.for("update") : await query;
  if (!channel) throw channelNotFound();
  const [member] = await tx
    .select()
    .from(s.channelMember)
    .where(
      and(
        eq(s.channelMember.organizationId, organizationId),
        eq(s.channelMember.channelId, channelId),
        eq(s.channelMember.userId, userId),
      ),
    );
  const access = channelAccessOf(channel, member, admin);
  // Private and direct channels do not exist for non-members.
  if (!access.canRead) throw channelNotFound();
  return access;
}

/** The channel of this row is one `userId` may read. */
export const channelReadable = (userId: string, organizationId: string) =>
  and(
    or(
      eq(s.channel.kind, "public"),
      sql`exists (select 1 from ${s.channelMember} cm
        where cm.channel_id = ${s.channel.id} and cm.user_id = ${userId})`,
    ),
    rowReadable(userId, organizationId, s.channel.projectId),
  )!;

/**
 * Whether what happens in a project may be told in this channel: anywhere for
 * one open to the organization, only in its own channels for a members-only
 * one, whose people alone read them.
 */
export async function channelHearsProject(
  tx: Tx | Database,
  organizationId: string,
  channelId: string,
  projectId: string | null,
) {
  if (!projectId) return true;
  const [row] = await tx
    .select({ id: s.channel.id })
    .from(s.channel)
    .innerJoin(
      s.project,
      and(
        eq(s.project.organizationId, s.channel.organizationId),
        eq(s.project.id, projectId),
      ),
    )
    .where(
      and(
        eq(s.channel.organizationId, organizationId),
        eq(s.channel.id, channelId),
        or(
          eq(s.project.visibility, "organization"),
          eq(s.channel.projectId, s.project.id),
        ),
      ),
    );
  return row !== undefined;
}

/** Channel ids among `channelIds` that `userId` may read. */
export async function readableChannelIds(
  tx: Tx | Database,
  organizationId: string,
  userId: string,
  channelIds: readonly string[],
): Promise<Set<string>> {
  if (!channelIds.length) return new Set();
  const rows = await tx
    .select({ id: s.channel.id })
    .from(s.channel)
    .where(
      and(
        eq(s.channel.organizationId, organizationId),
        anyOf(s.channel.id, channelIds),
        channelReadable(userId, organizationId),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

/** Whether `userId` is a member of the channel (for typing signals). */
export async function isChannelMember(
  tx: Tx | Database,
  organizationId: string,
  userId: string,
  channelId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ id: s.channelMember.id })
    .from(s.channelMember)
    .innerJoin(s.channel, eq(s.channel.id, s.channelMember.channelId))
    .where(
      and(
        eq(s.channelMember.organizationId, organizationId),
        eq(s.channelMember.channelId, channelId),
        eq(s.channelMember.userId, userId),
        channelReadable(userId, organizationId),
      ),
    );
  return row !== undefined;
}
