import { eq, getTableColumns, getTableName, sql, type SQL } from "drizzle-orm";
import {
  getTableConfig,
  type PgColumn,
  type PgTable,
} from "drizzle-orm/pg-core";
import * as s from "@lictory/core/db/schema";
import { eventReadable } from "@lictory/core/domain/audit-log";
import { childTables, projectTables } from "@lictory/core/domain/named-ids";
import {
  agentReadable,
  codeRowReadable,
  connectorReadable,
  factoryRowReadable,
  projectReadable,
  sessionReadable,
} from "@lictory/core/domain/project-access";
import type { Database, Tx } from "@lictory/core/domain/service";

// An export holds what the person who asked for it reads
// (docs/internals/project-access.md). A members-only project they are not in
// is not in it, nor is anything that tells of it: a row that names something
// of such a project, in any reference or structured value, stays out.

// Unused references to hidden things in rows that are not about them: the row
// is written without the reference, and without the name kept beside it.
const incidental: {
  table: PgTable;
  columns: string[];
  // Written with any of these references only when none is hidden.
  names?: Record<string, string[]>;
}[] = [
  {
    table: s.agent,
    columns: ["homeProjectId", "homeTeamId", "projectIds", "crew"],
  },
  { table: s.codeRepository, columns: ["lastProjectId"] },
  {
    table: s.codeReview,
    columns: ["agentId", "agentSessionId"],
    names: { agentName: ["agentId", "agentSessionId"] },
  },
  {
    table: s.codeWorkLink,
    columns: ["agentId", "agentSessionId"],
    names: { performedVia: ["agentId", "agentSessionId"] },
  },
  {
    table: s.autonomyPolicy,
    columns: ["implementerAgentIds", "reviewerAgentId", "reportingChannelId"],
  },
  {
    table: s.agentSession,
    columns: [
      "channelId",
      "threadRootMessageId",
      "parentSessionId",
      "startedBySessionId",
      "rootSessionId",
      "repositoryId",
      "integratedItems",
    ],
  },
  { table: s.channelMessage, columns: ["authorAgentId", "replyAuthors"] },
];
// Written by people: what a page says is the page's, like any other words.
const written = new Set(["page_commit.content"]);

export type ExportReader = {
  organizationId: string;
  userId: string;
  // The projects it holds, and those that do not exist for them.
  projects: string[];
  hidden: string[];
};

export async function exportReader(
  db: Database | Tx,
  organizationId: string,
  userId: string,
): Promise<ExportReader> {
  const rows = await db
    .select({
      id: s.project.id,
      read: sql<boolean>`${projectReadable(userId, organizationId, s.project.id)}`,
    })
    .from(s.project)
    .where(eq(s.project.organizationId, organizationId));
  const ids = (read: boolean) =>
    rows.filter((r) => r.read === read).map((r) => r.id);
  return { organizationId, userId, projects: ids(true), hidden: ids(false) };
}

// The id of everything hidden from them, as a subquery.
function hiddenIds({ organizationId, userId, hidden }: ExportReader) {
  const own: ReadonlySet<string> = new Set(projectTables);
  const inHidden = (table: string) =>
    sql`${sql.identifier(table)} t where t.organization_id = ${organizationId} and t.project_id = any(${sql.param(hidden)}::text[])`;
  // The rows of a table that belong to a hidden project through its parents.
  const childrenOf = (table: string): SQL =>
    own.has(table)
      ? sql`select t.id from ${inHidden(table)}`
      : sql.join(
          childTables
            .filter(([child]) => child === table)
            .map(([, column, parent]) => idsBy(table, column, parent)),
          sql` union all `,
        );
  const idsBy = (table: string, column: string, parent: string) =>
    sql`select t.id from ${sql.identifier(table)} t
      where t.organization_id = ${organizationId}
        and t.${sql.identifier(column)} in (${childrenOf(parent)})`;
  return sql.join(
    [
      sql`select unnest(${sql.param(hidden)}::text[]) as id`,
      ...projectTables.map((table) => sql`select t.id from ${inHidden(table)}`),
      ...childTables.map(([table, column, parent]) =>
        idsBy(table, column, parent),
      ),
      sql`select ${s.agent.id} from ${s.agent}
        where ${s.agent.organizationId} = ${organizationId}
          and not ${agentReadable(userId)}`,
      sql`select ${s.agentSession.id} from ${s.agentSession}
        where ${s.agentSession.organizationId} = ${organizationId}
          and not ${sessionReadable(userId)}`,
      // What an agent did is found by its token.
      sql`select ${s.accessToken.id} from ${s.accessToken}
        join ${s.agent} on ${s.agent.id} = ${s.accessToken.agentId}
        where ${s.agent.organizationId} = ${organizationId}
          and not ${agentReadable(userId)}`,
      sql`select ${s.connector.id} from ${s.connector}
        where ${s.connector.organizationId} = ${organizationId}
          and not ${connectorReadable(userId)}`,
      sql`select split_part(${s.codeEntity.key}, ':', 2) from ${s.codeEntity}
        where ${s.codeEntity.organizationId} = ${organizationId}
          and not ${codeRowReadable(userId)}`,
      sql`select split_part(${s.factoryEntity.key}, ':', 2) from ${s.factoryEntity}
        where ${s.factoryEntity.organizationId} = ${organizationId}
          and not ${factoryRowReadable(userId)}`,
    ],
    sql` union all `,
  );
}

const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
// Every string of a JSON value, the keys of its objects, and the ids inside
// its addresses.
const namedInJson = (value: SQL) => sql`
  select v #>> '{}' as id from jsonb_path_query(${value}, 'strict $.** ? (@.type() == "string")') v
  union all
  select v #>> '{}' from jsonb_path_query(${value}, 'strict $.** ? (@.type() == "object").keyvalue().key') v
  union all
  select m[1] from regexp_matches(${value}::text, ${`(${uuid})`}, 'g') m`;

// `is true` keeps the list of hidden ids one hash the statement builds once,
// instead of a join planned for every row.
const isHidden = (id: SQL, reader: ExportReader) =>
  sql`((${id} in (select h.id from (${hiddenIds(reader)}) h)) is true)`;

const columnsOf = (table: PgTable, omit: readonly string[] = []) => {
  const name = getTableName(table);
  return getTableConfig(table).columns.flatMap((column) => {
    const key = Object.entries(table).find(([, c]) => c === column)?.[0] ?? "";
    const type = column.getSQLType();
    const kind =
      type === "jsonb"
        ? ("json" as const)
        : type.endsWith("[]")
          ? ("array" as const)
          : /(^|_)id$/.test(column.name)
            ? ("id" as const)
            : null;
    return kind && !omit.includes(key) && !written.has(`${name}.${column.name}`)
      ? [{ key, column: column, kind }]
      : [];
  });
};
const incidentalOf = (table: PgTable) =>
  incidental.find((each) => each.table === table);

// The rows of a table the export may hold; undefined: all of them.
export function rowTold(
  table: PgTable,
  reader: ExportReader,
  omit: readonly string[] = [],
): SQL | undefined {
  if (!reader.hidden.length) return undefined;
  const columns = columnsOf(table, [
    ...omit,
    ...(incidentalOf(table)?.columns ?? []),
  ]);
  const ids = columns.filter((c) => c.kind === "id");
  const named = [
    ...(ids.length
      ? [
          sql`select unnest(array[${sql.join(
            ids.map((c) => sql`${c.column}`),
            sql`, `,
          )}]::text[]) as id`,
        ]
      : []),
    ...columns
      .filter((c) => c.kind === "array")
      .map((c) => sql`select unnest(${c.column}::text[]) as id`),
    ...columns
      .filter((c) => c.kind === "json")
      .map((c) => namedInJson(sql`${c.column}`)),
  ];
  if (!named.length) return undefined;
  const told = sql`not exists (
    select 1 from (${sql.join(named, sql` union all `)}) named
    where ${isHidden(sql`named.id`, reader)})`;
  return table === s.auditEvent
    ? sql`${told} and ${eventReadable(reader.userId, reader.organizationId, "audit_event")}`
    : told;
}

// The columns of a table written without their references to hidden things.
export function columnsTold(
  table: PgTable,
  reader: ExportReader,
): Record<string, SQL> {
  if (!reader.hidden.length) return {};
  const { columns: cleared = [], names = {} } = incidentalOf(table) ?? {};
  const columns = columnsOf(table).filter((c) => cleared.includes(c.key));
  const all: Record<string, PgColumn> = getTableColumns(table);
  return Object.fromEntries<SQL>([
    ...Object.entries(names).map(([key, of]): [string, SQL] => [
      key,
      sql`case when ${sql.join(
        of.map((id) => isHidden(sql`${sql.identifier(all[id]!.name)}`, reader)),
        sql` or `,
      )}
        then null else ${sql.identifier(all[key]!.name)} end`.mapWith(
        all[key]!,
      ),
    ]),
    ...columns.map(({ key, column, kind }): [string, SQL] => {
      const name = sql.identifier(column.name);
      const value =
        kind === "id"
          ? sql`case when ${isHidden(sql`${name}`, reader)} then null else ${name} end`
          : kind === "array"
            ? sql`array(select u.id from unnest(${name}) with ordinality u(id, n)
                  where not ${isHidden(sql`u.id`, reader)} order by u.n)`
            : sql`coalesce((select jsonb_agg(u.each order by u.n)
                  from jsonb_array_elements(${name}) with ordinality u(each, n)
                  where not exists (
                    select 1 from (${namedInJson(sql`u.each`)}) named
                    where ${isHidden(sql`named.id`, reader)})), '[]'::jsonb)`;
      return [key, sql`${value}`.mapWith(column)];
    }),
  ]);
}
