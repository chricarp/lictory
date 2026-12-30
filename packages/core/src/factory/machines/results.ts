import { and, asc, eq, isNull } from "drizzle-orm";
import { agentSession } from "@lictory/core/contracts/state-machines";
import * as s from "@lictory/core/db/schema";
import { DomainError } from "@lictory/core/domain/errors";
import type { Database } from "@lictory/core/domain/service";
import { mayPublish } from "@lictory/core/factory/store";
import { openFile } from "@lictory/core/factory/machines/work";
import { readable, type SessionActor } from "@lictory/core/factory/sessions";
import { filePath } from "@lictory/machine-protocol/files";
import { tr } from "@lictory/core/i18n/text";

// What a session on a machine made, for whoever can read the session.

export async function sessionResult(
  db: Database,
  actor: SessionActor,
  input: { organizationId: string; sessionId: string; patch?: boolean },
) {
  const session = await readable(
    db,
    actor,
    input.organizationId,
    input.sessionId,
  );
  const [[change], files, publish] = await Promise.all([
    db
      .select({
        base: s.sessionChange.base,
        head: s.sessionChange.head,
        files: s.sessionChange.files,
        truncated: s.sessionChange.truncated,
        updatedAt: s.sessionChange.updatedAt,
        ...(input.patch && { patch: s.sessionChange.patch }),
      })
      .from(s.sessionChange)
      .where(
        and(
          eq(s.sessionChange.organizationId, session.organizationId),
          eq(s.sessionChange.sessionId, session.id),
        ),
      ),
    db
      .select({
        id: s.sessionFile.id,
        name: s.sessionFile.name,
        size: s.sessionFile.size,
        createdAt: s.sessionFile.createdAt,
      })
      .from(s.sessionFile)
      .where(
        and(
          eq(s.sessionFile.organizationId, session.organizationId),
          eq(s.sessionFile.sessionId, session.id),
          isNull(s.sessionFile.uploadedById),
        ),
      )
      .orderBy(asc(s.sessionFile.createdAt)),
    mayPublish(db, session),
  ]);
  return {
    change: change
      ? {
          ...change,
          updatedAt: change.updatedAt.toISOString(),
          // The agent still works on it: this is its last checkpoint.
          live: agentSession.allows(session.status, "cancel"),
        }
      : null,
    files: files.map((f) => ({
      ...f,
      createdAt: f.createdAt.toISOString(),
      path: filePath(session.id, f.id),
    })),
    // The code host does not have the newest work.
    mayPublish: agentSession.allows(session.status, "publish") && publish,
  };
}

// A person opens a link to a file: it names the session alone.
export async function readSessionFile(
  db: Database,
  actor: SessionActor,
  { sessionId, fileId }: { sessionId: string; fileId: string },
) {
  const missing = new DomainError("not_found", tr("This file does not exist."));
  const [file] = await db
    .select()
    .from(s.sessionFile)
    .where(
      and(eq(s.sessionFile.id, fileId), eq(s.sessionFile.sessionId, sessionId)),
    );
  if (!file) throw missing;
  await readable(db, actor, file.organizationId, sessionId).catch(() => {
    throw missing;
  });
  return { name: file.name, content: openFile(file.organizationId, file) };
}
