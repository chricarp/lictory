import { and, eq, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import * as s from "@lictory/core/db/schema";
import {
  agentReadable,
  projectReadable,
  rowReadable,
  sessionReadable,
  sharedRowReadable,
} from "@lictory/core/domain/project-access";
import type { Database, Tx } from "@lictory/core/domain/service";

// Who may still be told what was told once (docs/internals/
// notifications.md): an inbox row, an email, an agent event. Asked in the
// query that reads or sends it, never remembered, so nobody who lost a
// project, a space or a channel hears of it again.

type Operand = AnyPgColumn | SQL;

// What a stored notice concerns. `detail` names the rest: the session it is
// from, the item in another project that blocks this one, a code host's
// repository or pull request, an agent.
export type Told = {
  organizationId: Operand;
  projectId: Operand;
  spaceId: Operand;
  channelId: Operand;
  detail: Operand;
};

// Rows the detail names that decide who may read it.
const decisive = [
  "sessionId",
  "agentId",
  "blockerId",
  "writeId",
  "repositoryId",
  "codePullRequestId",
  // A code host's too, beside a write; a specification's is no such row.
  "pullRequestId",
] as const;

export function toldReadable(userId: string, told: Told): SQL {
  const { organizationId, detail } = told;
  const named = (key: (typeof decisive)[number]) =>
    sql`${detail}->>${sql.raw(`'${key}'`)}`;
  // Readable when the detail names no such row, or this holds for it.
  const unless = (key: (typeof decisive)[number], holds: SQL) =>
    sql`(${named(key)} is null or ${holds})`;
  const codeReadable = (key: SQL) => sql`not exists (
    select 1 from ${s.codeEntity}
    where ${s.codeEntity.organizationId} = ${organizationId}
      and ${s.codeEntity.key} = ${key}
      and not ${sharedRowReadable(userId, organizationId, s.codeEntity.scopeKey)})`;
  return and(
    sql`(${told.projectId} is null
      or ${projectReadable(userId, organizationId, told.projectId)})`,
    sql`(${told.spaceId} is null or exists (
      select 1 from ${s.spaceReader}
      join ${s.space} on ${s.space.organizationId} = ${s.spaceReader.organizationId}
        and ${s.space.id} = ${s.spaceReader.spaceId}
      where ${s.spaceReader.organizationId} = ${organizationId}
        and ${s.spaceReader.spaceId} = ${told.spaceId}
        and ${s.spaceReader.userId} = ${userId}
        and ${rowReadable(userId, organizationId, s.space.projectId)}))`,
    sql`(${told.channelId} is null or exists (
      select 1 from ${s.channel}
      where ${s.channel.organizationId} = ${organizationId}
        and ${s.channel.id} = ${told.channelId}
        and ${or(
          eq(s.channel.kind, "public"),
          sql`exists (select 1 from ${s.channelMember} cm
            where cm.channel_id = ${s.channel.id} and cm.user_id = ${userId})`,
        )}
        and ${rowReadable(userId, organizationId, s.channel.projectId)}))`,
    unless(
      "sessionId",
      sql`exists (select 1 from ${s.agentSession}
        where ${s.agentSession.organizationId} = ${organizationId}
          and ${s.agentSession.id} = ${named("sessionId")}
          and ${sessionReadable(userId)})`,
    ),
    unless(
      "agentId",
      sql`not exists (select 1 from ${s.agent}
        where ${s.agent.organizationId} = ${organizationId}
          and ${s.agent.id} = ${named("agentId")}
          and not ${agentReadable(userId)})`,
    ),
    unless(
      "blockerId",
      sql`exists (select 1 from ${s.workItem}
        where ${s.workItem.organizationId} = ${organizationId}
          and ${s.workItem.id} = ${named("blockerId")}
          and ${projectReadable(userId, organizationId, s.workItem.projectId)})`,
    ),
    unless(
      "writeId",
      sql`not exists (select 1 from ${s.codeWrite}
        where ${s.codeWrite.organizationId} = ${organizationId}
          and ${s.codeWrite.id} = ${named("writeId")}
          and not ${codeReadable(sql`'codeRepository:' || ${s.codeWrite.repositoryId}`)})`,
    ),
    unless(
      "repositoryId",
      codeReadable(sql`'codeRepository:' || (${named("repositoryId")})`),
    ),
    unless(
      "codePullRequestId",
      codeReadable(sql`'codePullRequest:' || (${named("codePullRequestId")})`),
    ),
    unless(
      "pullRequestId",
      codeReadable(sql`'codePullRequest:' || (${named("pullRequestId")})`),
    ),
  )!;
}

// The same before anything is stored: whether this person may be told.
export async function mayBeTold(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  notice: {
    projectId?: string | null;
    spaceId?: string | null;
    channelId?: string | null;
    detail?: Record<string, unknown>;
  },
) {
  const text = (value: string | null | undefined) =>
    sql`${value ?? null}::text`;
  const [row] = await db.execute<{ readable: boolean }>(
    sql`select (${toldReadable(userId, {
      organizationId: text(organizationId),
      projectId: text(notice.projectId),
      spaceId: text(notice.spaceId),
      channelId: text(notice.channelId),
      detail: sql`${JSON.stringify(notice.detail ?? {})}::jsonb`,
    })}) as readable`,
  );
  return row?.readable === true;
}

// Whether the detail names something the project, space and channel of the
// notice do not already decide.
export const namesMore = (detail: Record<string, unknown> | undefined) =>
  decisive.some((key) => typeof detail?.[key] === "string");
