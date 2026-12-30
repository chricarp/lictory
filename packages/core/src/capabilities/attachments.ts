import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import * as s from "@lictory/core/db/schema";
import { requirePart } from "@lictory/core/domain/parts";
import {
  projectReadable,
  rowReadable,
} from "@lictory/core/domain/project-access";
import { assertOrganizationAccess } from "@lictory/core/domain/organization-access";
import { spaceLevelAtLeast } from "@lictory/core/contracts/protocol";
import { pageAccess } from "@lictory/core/spaces/access";
import { readableChannelIds } from "@lictory/core/channels/access";
import { StorageConfigurationError } from "@lictory/core/storage/errors";
import {
  SUPPORTED_FILE_EXTENSIONS,
  objectKey,
  removedObjectKey,
  validateFile,
} from "@lictory/core/storage/policy";
import {
  CapabilityError,
  defineCapability,
  everywhere,
  id,
  organizationId,
  type AnyCapability,
  type CapabilityContext,
  type Database,
} from "@lictory/core/capabilities/core";
import { tr } from "@lictory/core/i18n/text";

// Attachments on work items and Lictory Spaces pages. Bytes travel directly
// between the caller and object storage through short-lived presigned URLs;
// Lictory stores metadata under the organization lock after re-checking
// membership. Removal marks the row first (no new links) and then moves the
// bytes (old links stop working). A page's files follow its space's access:
// commenters attach files (they already add content every reader sees),
// readers list and download them, and nobody else learns they exist. A
// channel's files (attached to its messages) follow channel access: members
// of an active channel upload them, anyone who reads the channel lists and
// downloads them.

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

function storage(ctx: CapabilityContext) {
  if (!ctx.storage)
    throw new StorageConfigurationError(tr("No object storage is configured."));
  return ctx.storage();
}
async function lockedMember(tx: Tx, organizationId: string, userId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${organizationId}, 0))`,
  );
  await requireMember(tx, organizationId, userId);
}
async function requireMember(
  db: Database | Tx,
  organizationId: string,
  userId: string,
) {
  const [member] = await db
    .select({ id: s.member.id })
    .from(s.member)
    .where(
      and(
        eq(s.member.organizationId, organizationId),
        eq(s.member.userId, userId),
      ),
    );
  if (!member)
    throw new CapabilityError(
      "forbidden",
      tr("You are not a member of this organization."),
    );
  await assertOrganizationAccess(db, userId, organizationId);
}
// The page's space access for a file operation: `comment` to attach, `view`
// to list, download, finish or remove. People without access get not found.
async function requirePageAccess(
  db: Database | Tx,
  organizationId: string,
  userId: string,
  pageId: string,
  level: "view" | "comment",
  missing = tr("Page not found."),
) {
  await requirePart(db, organizationId, "work");
  const row = await pageAccess(db, { organizationId, userId }, pageId);
  if (!row?.level) throw new CapabilityError("not_found", missing);
  if (level === "comment") {
    if (!spaceLevelAtLeast(row.level, "comment"))
      throw new CapabilityError(
        "forbidden",
        tr(
          "You can view {name} but not add files to it. Ask one of its administrators for comment or edit access.",
          { name: row.space.name },
        ),
      );
    if (row.space.archivedAt || row.page.archivedAt)
      throw new CapabilityError(
        "conflict",
        tr("This page is archived. Restore it before adding files."),
      );
  }
  return row;
}

// A channel's access for a file operation: `post` (a member of an active
// channel) to attach, `read` to list, download, finish or remove. People
// who cannot read the channel get not found.
async function requireChannelAccess(
  db: Database | Tx,
  organizationId: string,
  userId: string,
  channelId: string,
  level: "read" | "post",
  missing = tr("Channel not found."),
) {
  await requirePart(db, organizationId, "work");
  if (
    !(await readableChannelIds(db, organizationId, userId, [channelId])).has(
      channelId,
    )
  )
    throw new CapabilityError("not_found", missing);
  if (level === "read") return;
  const [row] = await db
    .select({ archivedAt: s.channel.archivedAt, memberId: s.channelMember.id })
    .from(s.channel)
    .leftJoin(
      s.channelMember,
      and(
        eq(s.channelMember.channelId, s.channel.id),
        eq(s.channelMember.userId, userId),
      ),
    )
    .where(
      and(
        eq(s.channel.organizationId, organizationId),
        eq(s.channel.id, channelId),
      ),
    );
  if (!row?.memberId)
    throw new CapabilityError(
      "forbidden",
      tr("Join the channel to add files to it."),
    );
  if (row.archivedAt)
    throw new CapabilityError(
      "conflict",
      tr("This channel is archived. Restore it before adding files."),
    );
}

// What a file belongs to: a work item, a page or a channel, exactly one.
const fileOwner = {
  workItemId: id.optional().describe("The work item the file belongs to."),
  pageId: id
    .optional()
    .describe(
      "The Lictory Spaces page the file belongs to (instead of workItemId).",
    ),
  channelId: id
    .optional()
    .describe(
      "The channel the file is attached in (for postChannelMessage attachmentIds).",
    ),
};
const oneOwner = (input: {
  workItemId?: string;
  pageId?: string;
  channelId?: string;
}) =>
  [input.workItemId, input.pageId, input.channelId].filter(Boolean).length ===
  1;
const oneOwnerMessage = {
  message:
    "Name one owner: a work item (workItemId), a page (pageId) or a channel (channelId).",
};

// A work item's file is its project's; a page's and a channel's follow theirs,
// checked above.
const fileReadable = (userId: string) =>
  rowReadable(userId, s.fileObject.organizationId, s.fileObject.projectId);
const itemOf = (organizationId: string, userId: string, workItemId: string) =>
  and(
    eq(s.workItem.organizationId, organizationId),
    eq(s.workItem.id, workItemId),
    projectReadable(userId, organizationId, s.workItem.projectId),
  );

async function fileOf(
  ctx: CapabilityContext,
  organizationId: string,
  fileId: string,
) {
  const [file] = await ctx.db
    .select()
    .from(s.fileObject)
    .where(
      and(
        eq(s.fileObject.id, fileId),
        eq(s.fileObject.organizationId, organizationId),
        fileReadable(ctx.principal.userId),
      ),
    );
  if (!file) throw new CapabilityError("not_found", tr("File not found."));
  return file;
}

const listAttachments = defineCapability({
  name: "listAttachments",
  title: "List attachments",
  description:
    "Files attached to a work item (workItemId), to a page (pageId; readers of its space) or in a channel (channelId; readers of the channel).",
  kind: "query",
  surfaces: everywhere,
  input: z
    .object({ organizationId, ...fileOwner })
    .refine(oneOwner, oneOwnerMessage),
  async run(ctx, input) {
    const userId = ctx.principal.userId;
    await requireMember(ctx.db, input.organizationId, userId);
    if (input.pageId)
      await requirePageAccess(
        ctx.db,
        input.organizationId,
        userId,
        input.pageId,
        "view",
      );
    else if (input.channelId)
      await requireChannelAccess(
        ctx.db,
        input.organizationId,
        userId,
        input.channelId,
        "read",
      );
    else {
      const [item] = await ctx.db
        .select({ id: s.workItem.id })
        .from(s.workItem)
        .where(itemOf(input.organizationId, userId, input.workItemId!));
      if (!item)
        throw new CapabilityError("not_found", tr("Work item not found."));
    }
    const files = await ctx.db.query.fileObject.findMany({
      where: and(
        eq(s.fileObject.organizationId, input.organizationId),
        input.pageId
          ? eq(s.fileObject.pageId, input.pageId)
          : input.channelId
            ? eq(s.fileObject.channelId, input.channelId)
            : eq(s.fileObject.workItemId, input.workItemId!),
        sql`${s.fileObject.readyAt} is not null`,
        sql`${s.fileObject.removedAt} is null`,
      ),
      orderBy: (t, { desc }) => [desc(t.createdAt)],
    });
    return files.map(
      ({ id, filename, mimeType, size, createdAt, createdById }) => ({
        id,
        filename,
        mimeType,
        size,
        createdAt,
        createdById,
        url: `/api/files/${id}`,
      }),
    );
  },
});

const startAttachmentUpload = defineCapability({
  name: "startAttachmentUpload",
  title: "Start attachment upload",
  description: `Reserve an attachment on a work item (workItemId), a page (pageId; comment or edit access to its space) or in a channel you are a member of (channelId; then pass its id to postChannelMessage's attachmentIds) and get a presigned URL. PUT the bytes to \`uploadUrl\` with \`headers\` within five minutes, then call finishAttachmentUpload. Allowed types: ${SUPPORTED_FILE_EXTENSIONS.join(", ")}. Files must be between 1 byte and 25 MB.`,
  kind: "command",
  surfaces: everywhere,
  external: true,
  input: z
    .object({
      organizationId,
      ...fileOwner,
      filename: z
        .string()
        .max(255)
        .describe("File name with its extension, such as diagram.png."),
      mimeType: z
        .string()
        .max(200)
        .describe("The file's media type, such as image/png."),
      size: z.number().int().min(1).describe("Size in bytes (at most 25 MB)."),
    })
    .refine(oneOwner, oneOwnerMessage),
  async run(ctx, input) {
    const userId = ctx.principal.userId;
    await requireMember(ctx.db, input.organizationId, userId);
    try {
      validateFile(input.filename, input.mimeType, input.size);
    } catch (error) {
      throw new CapabilityError("validation", (error as Error).message);
    }
    // Refuse before signing anything when the page cannot take files.
    if (input.pageId)
      await requirePageAccess(
        ctx.db,
        input.organizationId,
        userId,
        input.pageId,
        "comment",
      );
    if (input.channelId)
      await requireChannelAccess(
        ctx.db,
        input.organizationId,
        userId,
        input.channelId,
        "post",
      );
    const fileId = crypto.randomUUID();
    const key = objectKey(input.organizationId, fileId);
    // Validate storage configuration before reserving metadata.
    const uploadUrl = await storage(ctx).presignUpload(
      key,
      input.mimeType,
      input.size,
    );
    await ctx.db.transaction(async (tx) => {
      await lockedMember(tx, input.organizationId, userId);
      const owner = input.channelId
        ? await (async () => {
            await requireChannelAccess(
              tx,
              input.organizationId,
              userId,
              input.channelId!,
              "post",
            );
            return {
              projectId: null,
              workItemId: null,
              pageId: null,
              channelId: input.channelId!,
            };
          })()
        : input.pageId
          ? {
              projectId: null,
              workItemId: null,
              channelId: null,
              pageId: (
                await requirePageAccess(
                  tx,
                  input.organizationId,
                  userId,
                  input.pageId,
                  "comment",
                )
              ).page.id,
            }
          : await (async () => {
              const [item] = await tx
                .select()
                .from(s.workItem)
                .where(itemOf(input.organizationId, userId, input.workItemId!));
              if (!item || item.archivedAt)
                throw new CapabilityError(
                  "not_found",
                  tr("Work item not found."),
                );
              return {
                projectId: item.projectId,
                workItemId: item.id,
                pageId: null,
                channelId: null,
              };
            })();
      await tx.insert(s.fileObject).values({
        id: fileId,
        organizationId: input.organizationId,
        ...owner,
        objectKey: key,
        filename: input.filename,
        mimeType: input.mimeType,
        size: input.size,
        createdById: userId,
      });
    });
    return {
      id: fileId,
      uploadUrl,
      headers: { "Content-Type": input.mimeType, "If-None-Match": "*" },
    };
  },
});

const finishAttachmentUpload = defineCapability({
  name: "finishAttachmentUpload",
  title: "Finish attachment upload",
  description:
    "Confirm an upload reached storage. Returns the attachment URL to reference in Markdown.",
  kind: "command",
  surfaces: everywhere,
  external: true,
  idempotent: true,
  input: z.object({
    organizationId,
    id: z
      .uuid()
      .describe("The attachment id (returned by startAttachmentUpload)."),
  }),
  async run(ctx, input) {
    const userId = ctx.principal.userId;
    await requireMember(ctx.db, input.organizationId, userId);
    const file = await fileOf(ctx, input.organizationId, input.id);
    if (file.pageId)
      await requirePageAccess(
        ctx.db,
        input.organizationId,
        userId,
        file.pageId,
        "view",
        tr("File not found."),
      );
    if (file.channelId)
      await requireChannelAccess(
        ctx.db,
        input.organizationId,
        userId,
        file.channelId,
        "read",
        tr("File not found."),
      );
    if (file.createdById !== userId)
      throw new CapabilityError(
        "forbidden",
        tr("Only the uploader can finish this upload."),
      );
    if (!file.readyAt && Date.now() - file.createdAt.getTime() > 10 * 60_000)
      throw new CapabilityError(
        "unavailable",
        tr("Upload expired. Try again."),
        {
          status: 410,
        },
      );
    const head = await storage(ctx)
      .stat(file.objectKey)
      .catch(() => {
        throw new CapabilityError(
          "conflict",
          tr("Upload has not reached storage."),
        );
      });
    if (head.size !== file.size || head.contentType !== file.mimeType)
      throw new CapabilityError(
        "validation",
        tr("Uploaded file size or type does not match the request."),
      );
    await ctx.db.transaction(async (tx) => {
      await lockedMember(tx, input.organizationId, userId);
      await tx
        .update(s.fileObject)
        .set({ readyAt: file.readyAt ?? new Date() })
        .where(
          and(
            eq(s.fileObject.id, file.id),
            eq(s.fileObject.organizationId, input.organizationId),
          ),
        );
    });
    ctx.effects.track(
      "attachment_uploaded",
      {
        organization_id: input.organizationId,
        ...(file.pageId
          ? { page_id: file.pageId }
          : file.channelId
            ? { channel_id: file.channelId }
            : { project_id: file.projectId, work_item_id: file.workItemId }),
        file_size: file.size,
        file_kind: file.mimeType.startsWith("image/") ? "image" : "document",
      },
      `${file.id}:uploaded`,
    );
    return { id: file.id, url: `/api/files/${file.id}` };
  },
});

// Signed download URLs are bearer links to an object key and cannot be revoked.
// Moving the bytes to a retained key makes every link issued before the removal
// fail. Safe to repeat: a retry finishes a move that was interrupted.
async function retireObject(
  ctx: CapabilityContext,
  file: typeof s.fileObject.$inferSelect,
) {
  const retired = removedObjectKey(file.organizationId, file.id);
  if (file.objectKey === retired) return;
  const store = storage(ctx);
  try {
    await store.copy(file.objectKey, retired).catch(async (error) => {
      // An earlier attempt may have copied and deleted the source already.
      if (
        !(await store.stat(retired).then(
          () => true,
          () => false,
        ))
      )
        throw error;
    });
    await store.delete(file.objectKey);
  } catch {
    throw new CapabilityError(
      "external",
      tr(
        "The attachment was removed, but storage did not confirm that earlier download links were revoked. Those links expire within a minute; retry removeAttachment to finish.",
      ),
      { retryable: true },
    );
  }
  await ctx.db.transaction(async (tx) => {
    await lockedMember(tx, file.organizationId, ctx.principal.userId);
    await tx
      .update(s.fileObject)
      .set({ objectKey: retired })
      .where(
        and(
          eq(s.fileObject.id, file.id),
          eq(s.fileObject.organizationId, file.organizationId),
          eq(s.fileObject.objectKey, file.objectKey),
        ),
      );
  });
}

const removeAttachment = defineCapability({
  name: "removeAttachment",
  title: "Remove attachment",
  description:
    "Uploader only: remove an attachment from the item. It can no longer be downloaded, including through links issued before the removal; the bytes are retained privately. Returns `removed: false` when it was already removed.",
  kind: "command",
  surfaces: everywhere,
  destructive: true,
  idempotent: true,
  input: z.object({
    organizationId,
    id: z
      .uuid()
      .describe("The attachment id (returned by startAttachmentUpload)."),
  }),
  async run(ctx, input) {
    const userId = ctx.principal.userId;
    await requireMember(ctx.db, input.organizationId, userId);
    const file = await fileOf(ctx, input.organizationId, input.id);
    if (file.pageId)
      await requirePageAccess(
        ctx.db,
        input.organizationId,
        userId,
        file.pageId,
        "view",
        tr("File not found."),
      );
    if (file.channelId)
      await requireChannelAccess(
        ctx.db,
        input.organizationId,
        userId,
        file.channelId,
        "read",
        tr("File not found."),
      );
    if (file.createdById !== userId)
      throw new CapabilityError(
        "forbidden",
        tr("Only the uploader can remove this attachment."),
      );
    const removed = await ctx.db.transaction(async (tx) => {
      await lockedMember(tx, input.organizationId, userId);
      const rows = await tx
        .update(s.fileObject)
        .set({ removedAt: new Date() })
        .where(
          and(
            eq(s.fileObject.id, file.id),
            eq(s.fileObject.organizationId, input.organizationId),
            isNull(s.fileObject.removedAt),
          ),
        )
        .returning({ id: s.fileObject.id });
      return rows.length > 0;
    });
    if (removed)
      ctx.effects.track(
        "attachment_removed",
        {
          organization_id: input.organizationId,
          ...(file.pageId
            ? { page_id: file.pageId }
            : { work_item_id: file.workItemId }),
        },
        `${file.id}:removed`,
      );
    // Download links are only ever issued for finished uploads.
    if (file.readyAt) await retireObject(ctx, file);
    return { removed };
  },
});

const getAttachmentDownloadUrl = defineCapability({
  name: "getAttachmentDownloadUrl",
  title: "Get attachment download URL",
  description:
    "A short-lived URL to download an attachment's bytes. The file id appears in `/api/files/<id>` references inside specifications, pages, comments and channel messages. A page's files are available to readers of its space, a channel's to readers of the channel.",
  kind: "query",
  surfaces: everywhere,
  external: true,
  input: z.object({
    fileId: id.describe(
      "The file id: the <id> of an /api/files/<id> reference.",
    ),
    inline: z
      .boolean()
      .default(false)
      .describe(
        "true: a URL that displays the file instead of downloading it.",
      ),
  }),
  async run(ctx, input) {
    const [file] = await ctx.db
      .select()
      .from(s.fileObject)
      .where(
        and(
          eq(s.fileObject.id, input.fileId),
          isNotNull(s.fileObject.readyAt),
          fileReadable(ctx.principal.userId),
        ),
      );
    if (!file || file.removedAt)
      throw new CapabilityError("not_found", tr("File not found."));
    await requireMember(ctx.db, file.organizationId, ctx.principal.userId);
    if (file.pageId)
      await requirePageAccess(
        ctx.db,
        file.organizationId,
        ctx.principal.userId,
        file.pageId,
        "view",
        tr("File not found."),
      );
    if (file.channelId)
      await requireChannelAccess(
        ctx.db,
        file.organizationId,
        ctx.principal.userId,
        file.channelId,
        "read",
        tr("File not found."),
      );
    return {
      url: await storage(ctx).presignDownload(
        file.objectKey,
        file.filename,
        file.mimeType,
        input.inline,
      ),
      filename: file.filename,
      mimeType: file.mimeType,
      size: file.size,
    };
  },
});

export const attachmentCapabilities = [
  listAttachments,
  startAttachmentUpload,
  finishAttachmentUpload,
  removeAttachment,
  getAttachmentDownloadUrl,
] as AnyCapability[];
