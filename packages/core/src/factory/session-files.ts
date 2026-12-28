import { createHash } from "node:crypto";
import { and, count, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import {
  authorize,
  type Database,
  type Tx,
} from "@lictory/core/domain/service";
import { own } from "@lictory/core/factory/machines/base";
import { SESSION_FILE } from "@lictory/core/factory/machines/work";
import { factoryWrite } from "@lictory/core/factory/store";
import { sealBytes } from "@lictory/core/lib/credentials";
import {
  fileLink,
  fileName,
  MAX_FILE,
  MAX_PEOPLE_FILES,
  MAX_START_FILES,
  MOST_MESSAGE_FILES,
  MOST_PEOPLE_FILES,
} from "@lictory/machine-protocol/files";
import { tr } from "@lictory/core/i18n/text";

// What a person gives an agent with their words. A file is uploaded first and
// waits for its uploader alone; sending the words hands it to the session,
// which it is deleted with. Unsent ones expire (`machines/retention.ts`).

const f = s.sessionFile;
const MB = 2 ** 20;
const invalid = (why: string) => new DomainError("validation", why);

const unsentOf = (organizationId: string, userId: string) =>
  and(
    eq(f.organizationId, organizationId),
    eq(f.uploadedById, userId),
    isNull(f.sessionId),
  );
const held = {
  n: count(),
  size: sql<number>`coalesce(sum(${f.size}), 0)::int`,
};

export async function uploadSessionFile(
  db: Database,
  userId: string,
  input: { organizationId: string; name: string; content: Buffer },
) {
  const { organizationId, content } = input;
  const name = fileName(input.name);
  if (!content.length) throw invalid(tr("{name} is empty.", { name }));
  if (content.length > MAX_FILE)
    throw invalid(
      tr("Files can be up to {limit} MB each.", { limit: MAX_FILE / MB }),
    );
  return factoryWrite(db, organizationId, async (tx) => {
    await authorize(tx, userId, organizationId, "factory");
    // One person's uploads take turns, so together they keep to the limit.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`files:${organizationId}:${userId}`}, 0))`,
    );
    const [unsent] = await tx
      .select(held)
      .from(f)
      .where(unsentOf(organizationId, userId));
    if (
      unsent!.n >= MOST_PEOPLE_FILES ||
      unsent!.size + content.length > MAX_PEOPLE_FILES
    )
      throw invalid(
        tr(
          "Too many files wait to be sent. Remove some, or send what you have.",
        ),
      );
    const id = crypto.randomUUID();
    await tx.insert(f).values({
      id,
      organizationId,
      uploadedById: userId,
      name,
      size: content.length,
      digest: createHash("sha256").update(content).digest("hex"),
      content: sealBytes(organizationId, SESSION_FILE, id, content),
    });
    return { id, name, size: content.length };
  });
}

// Takes back a file that was not sent yet.
export const removeSessionFile = (
  db: Database,
  userId: string,
  { organizationId, id }: { organizationId: string; id: string },
) =>
  factoryWrite(db, organizationId, async (tx) => {
    await authorize(tx, userId, organizationId, "factory");
    await tx
      .delete(f)
      .where(and(own(f, organizationId, id), unsentOf(organizationId, userId)));
  });

// The links that name a person's files in what they wrote. `take` gives them
// to the session, once its row exists.
export async function filesToSend(
  tx: Tx,
  userId: string,
  session: { organizationId: string; id: string },
  ids: readonly string[] | undefined,
) {
  const wanted = [...new Set(ids)];
  if (!wanted.length) return { links: "", take: async () => undefined };
  const { organizationId } = session;
  if (wanted.length > MOST_MESSAGE_FILES)
    throw invalid(
      tr("Send up to {limit} files at once.", { limit: MOST_MESSAGE_FILES }),
    );
  const mine = and(unsentOf(organizationId, userId), inArray(f.id, wanted));
  const rows = await tx
    .select({ id: f.id, name: f.name, size: f.size })
    .from(f)
    .where(mine)
    .for("update");
  if (rows.length < wanted.length)
    throw invalid(
      tr("A file is no longer here. Remove it and attach it again."),
    );
  const size = rows.reduce((sum, r) => sum + r.size, 0);
  if (size > MAX_START_FILES)
    throw invalid(
      tr("Send up to {limit} MB at once.", { limit: MAX_START_FILES / MB }),
    );
  const [sent] = await tx
    .select(held)
    .from(f)
    .where(
      and(
        eq(f.organizationId, organizationId),
        eq(f.sessionId, session.id),
        isNotNull(f.uploadedById),
      ),
    );
  if (
    sent!.n + rows.length > MOST_PEOPLE_FILES ||
    sent!.size + size > MAX_PEOPLE_FILES
  )
    throw invalid(
      tr("A session takes up to {files} files and {size} MB from people.", {
        files: MOST_PEOPLE_FILES,
        size: MAX_PEOPLE_FILES / MB,
      }),
    );
  return {
    links: wanted
      .map((id) =>
        fileLink(
          session.id,
          rows.find((r) => r.id === id)!,
        ),
      )
      .join("\n"),
    take: async () => {
      await tx.update(f).set({ sessionId: session.id }).where(mine);
    },
  };
}
