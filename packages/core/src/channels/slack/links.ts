import { and, eq, isNull, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import {
  authorize,
  isAdmin,
  lock,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { recordAuditEvent } from "@lictory/core/domain/audit";
import {
  isMembersOnly,
  rowReadable,
} from "@lictory/core/domain/project-access";
import { readChannelAccess } from "@lictory/core/channels/access";
import { appendSystemMessage } from "@lictory/core/channels/writer";
import { signalWork } from "@lictory/core/jobs/signal";
import type { SlackClient } from "@lictory/core/channels/slack/api";
import {
  botToken,
  installationOf,
} from "@lictory/core/channels/slack/installation";
import { tr } from "@lictory/core/i18n/text";

// Linking a Lictory channel to a Slack channel
// (docs/internals/channels.md#slack). A person who manages the Lictory
// channel links it to a Slack channel the Lictory app is in; a public
// channel links only to a public Slack channel and a private one only to a
// private one, so linking never widens who can read a conversation. The
// channels of a members-only project link to private ones only. Direct
// conversations are never linked. Unlinking keeps both histories.

export const BACKFILL_MAX = 200;

export const needsPrivateSlack = (slackName: string) =>
  tr(
    "This channel belongs to a members-only project, and everyone in the Slack workspace can read #{name}. Link it to a private Slack channel.",
    { name: slackName },
  );

async function manageable(
  tx: Tx,
  userId: string,
  organizationId: string,
  channelId: string,
) {
  const membership = await authorize(tx, userId, organizationId);
  const access = await readChannelAccess(
    tx,
    organizationId,
    userId,
    channelId,
    isAdmin(membership),
  );
  if (access.channel.kind === "direct")
    throw new DomainError(
      "validation",
      tr("Direct conversations are not linked to Slack."),
    );
  if (!access.canManage)
    throw new DomainError(
      "forbidden",
      tr(
        "Only members of #{name} (or organization administrators, for public channels) link it to Slack.",
        { name: access.channel.name ?? "channel" },
      ),
    );
  return access;
}

async function connected(tx: Database | Tx, organizationId: string) {
  const installation = await installationOf(tx, organizationId);
  if (installation?.status !== "connected")
    throw new DomainError(
      "unavailable",
      tr(
        "Slack is not connected. An organization administrator connects it in Organization settings → Slack.",
      ),
    );
  return installation;
}

/** Slack channels the Lictory app is in, and whether each is linked. */
export async function listSlackChannels(
  db: Database,
  client: SlackClient,
  userId: string,
  organizationId: string,
) {
  const installation = await db.transaction(async (tx) => {
    await authorize(tx, userId, organizationId);
    return connected(tx, organizationId);
  });
  const channels = await client.botChannels(botToken(installation));
  const links = await db
    .select({
      externalId: s.channelExternalLink.externalId,
      known: sql<boolean>`${rowReadable(userId, organizationId, s.channel.projectId)}`,
    })
    .from(s.channelExternalLink)
    .innerJoin(
      s.channel,
      and(
        eq(s.channel.organizationId, s.channelExternalLink.organizationId),
        eq(s.channel.id, s.channelExternalLink.channelId),
      ),
    )
    .where(
      and(
        eq(s.channelExternalLink.organizationId, organizationId),
        eq(s.channelExternalLink.source, "slack"),
        isNull(s.channelExternalLink.unlinkedAt),
      ),
    );
  const linked = new Map(links.map((l) => [l.externalId, l.known]));
  return {
    teamName: installation.teamName,
    // One that a project they are not in talks through is not offered.
    channels: channels
      .filter((c) => linked.get(c.id) !== false)
      .map((c) => ({
        id: c.id,
        name: c.name,
        isPrivate: c.isPrivate,
        linked: linked.has(c.id),
      })),
  };
}

export function slackChannelUrl(teamUrl: string | null, channelId: string) {
  if (!teamUrl) return null;
  try {
    return new URL(`archives/${encodeURIComponent(channelId)}`, teamUrl).href;
  } catch {
    return null;
  }
}

export async function linkSlackChannel(
  db: Database,
  client: SlackClient,
  userId: string,
  input: {
    organizationId: string;
    channelId: string;
    slackChannelId: string;
    backfill?: number;
  },
) {
  const { organizationId, channelId } = input;
  const backfill = Math.max(0, Math.min(BACKFILL_MAX, input.backfill ?? 0));
  const installation = await db.transaction(async (tx) => {
    await manageable(tx, userId, organizationId, channelId);
    return connected(tx, organizationId);
  });
  // Network outside any transaction.
  const info = await client.channelInfo(
    botToken(installation),
    input.slackChannelId,
  );
  if (!info.isMember)
    throw new DomainError(
      "validation",
      tr(
        "The Lictory app is not in #{name} in Slack. Invite it there first (/invite @Lictory).",
        { name: info.name },
      ),
    );
  if (info.isArchived)
    throw new DomainError(
      "validation",
      tr("#{name} is archived in Slack.", { name: info.name }),
    );
  return db.transaction(async (tx) => {
    await lock(tx, organizationId);
    const access = await manageable(tx, userId, organizationId, channelId);
    const current = await connected(tx, organizationId);
    if (current.teamId !== installation.teamId)
      throw new DomainError(
        "conflict",
        tr("Slack was reinstalled meanwhile. Try again."),
      );
    if (access.channel.archivedAt)
      throw new DomainError(
        "conflict",
        tr("This channel is archived. Restore it to link it."),
        undefined,
        "invalid_state",
      );
    const membersOnly = await isMembersOnly(
      tx,
      organizationId,
      access.channel.projectId,
    );
    const isPrivate = access.channel.kind === "private" || membersOnly;
    if (membersOnly && !info.isPrivate)
      throw new DomainError("validation", needsPrivateSlack(info.name));
    if (isPrivate !== info.isPrivate)
      throw new DomainError(
        "validation",
        isPrivate
          ? tr(
              "#{name} is private: link it to a private Slack channel, so people outside it never read it in Slack.",
              { name: access.channel.name ?? "channel" },
            )
          : tr(
              "#{name} is public in Lictory: link it to a public Slack channel, so a private Slack conversation is never shown to the whole organization.",
              { name: access.channel.name ?? "channel" },
            ),
      );
    if (access.channel.externalId) {
      if (
        access.channel.externalSource === "slack" &&
        access.channel.externalId === info.id
      ) {
        const [existing] = await activeLink(tx, organizationId, channelId);
        return { linkId: existing?.id ?? null, replayed: true };
      }
      throw new DomainError(
        "conflict",
        tr(
          "This channel is already linked to an external channel. Unlink it first.",
        ),
      );
    }
    const [taken] = await tx
      .select({
        known: sql<boolean>`${rowReadable(userId, organizationId, s.channel.projectId)}`,
      })
      .from(s.channelExternalLink)
      .innerJoin(
        s.channel,
        and(
          eq(s.channel.organizationId, s.channelExternalLink.organizationId),
          eq(s.channel.id, s.channelExternalLink.channelId),
        ),
      )
      .where(
        and(
          eq(s.channelExternalLink.organizationId, organizationId),
          eq(s.channelExternalLink.source, "slack"),
          eq(s.channelExternalLink.externalId, info.id),
          isNull(s.channelExternalLink.unlinkedAt),
        ),
      );
    if (taken)
      throw new DomainError(
        "conflict",
        taken.known
          ? tr(
              "#{name} in Slack is already linked to another Lictory channel.",
              { name: info.name },
            )
          : tr(
              "#{name} in Slack can't be linked. Choose another Slack channel.",
              { name: info.name },
            ),
      );
    const [link] = await tx
      .insert(s.channelExternalLink)
      .values({
        organizationId,
        channelId,
        source: "slack",
        externalId: info.id,
        externalName: info.name,
        externalUrl: slackChannelUrl(current.teamUrl, info.id),
        backfillLimit: backfill,
        linkedById: userId,
      })
      .returning({ id: s.channelExternalLink.id });
    // The system line comes first: it is Lictory's own and is not sent.
    await appendSystemMessage(tx, {
      organizationId,
      channelId,
      actorId: userId,
      kind: "system",
      body: tr("linked this channel to #{name} in Slack", { name: info.name }),
    });
    await tx
      .update(s.channel)
      .set({ externalSource: "slack", externalId: info.id })
      .where(
        and(
          eq(s.channel.organizationId, organizationId),
          eq(s.channel.id, channelId),
        ),
      );
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: userId },
      action: "slack.channel_linked",
      target: { type: "channel", id: channelId, label: access.channel.name },
      detail: { slackChannel: info.id, slackChannelName: info.name, backfill },
    });
    if (backfill) await signalWork(tx, "slack");
    return { linkId: link!.id, replayed: false };
  });
}

function activeLink(
  tx: Database | Tx,
  organizationId: string,
  channelId: string,
) {
  return tx
    .select()
    .from(s.channelExternalLink)
    .where(
      and(
        eq(s.channelExternalLink.organizationId, organizationId),
        eq(s.channelExternalLink.channelId, channelId),
        isNull(s.channelExternalLink.unlinkedAt),
      ),
    );
}

/** Stops the sync. Both histories stay where they are. */
export async function unlinkSlackChannel(
  db: Database,
  userId: string,
  input: { organizationId: string; channelId: string },
) {
  const { organizationId, channelId } = input;
  return db.transaction(async (tx) => {
    await lock(tx, organizationId);
    const access = await manageable(tx, userId, organizationId, channelId);
    const [link] = await activeLink(tx, organizationId, channelId);
    if (!link) return { ok: true, replayed: true };
    await tx
      .update(s.channelExternalLink)
      .set({ unlinkedAt: new Date(), unlinkedById: userId })
      .where(eq(s.channelExternalLink.id, link.id));
    await tx
      .update(s.channel)
      .set({ externalSource: null, externalId: null })
      .where(
        and(
          eq(s.channel.organizationId, organizationId),
          eq(s.channel.id, channelId),
        ),
      );
    await tx
      .update(s.channelMirror)
      .set({ dueAt: null, leasedUntil: null })
      .where(eq(s.channelMirror.linkId, link.id));
    if (!access.channel.archivedAt)
      await appendSystemMessage(tx, {
        organizationId,
        channelId,
        actorId: userId,
        kind: "system",
        body: tr("unlinked this channel from #{name} in Slack", {
          name: link.externalName,
        }),
      });
    await recordAuditEvent(tx, {
      organizationId,
      actor: { id: userId },
      action: "slack.channel_unlinked",
      target: { type: "channel", id: channelId, label: access.channel.name },
      detail: { slackChannel: link.externalId },
    });
    return { ok: true, replayed: false };
  });
}
