import { sendStatement } from "@lictory/core/db/compiled-reads";
import {
  projectReadableText,
  viewerValues,
} from "@lictory/core/domain/project-access";
import type { Database, Tx } from "@lictory/core/domain/service";

// Which members-only project an id belongs to, whatever it is the id of
// (docs/internals/project-access.md#named-ids). Everything a project holds
// is found here once: a table that holds something of a project gets a line,
// and `named-ids.test.ts` fails for one that has none.
//
// What several projects share (agents, repositories, pull requests, issues,
// connectors),
// and what belongs to one of those alone, is hidden only when every project
// it is for is (`entity_scope`).
//
// Two callers. A caller's input (`withoutHidden`): an id of a project that
// does not exist for the person is replaced by one that was never given out,
// so the operation answers exactly as for an address that never existed. And
// the audit log, which records the project an entry is about.

// Tables whose rows name their project.
export const projectTables = [
  "discipline",
  "label",
  "milestone",
  "team",
  "workflow_status",
  "iteration",
  "readiness_revision",
  "work_item",
  "decision",
  "work_item_claim",
  "autopilot_merge",
  "code_work_link",
  "project_secret",
  "budget",
  "channel",
  "space",
  "intelligence_context_entry",
  "page_context_link",
  "agent_responsibility",
  "agent_event",
  "agent_trigger_event",
  "agent_session",
  "saved_view",
  "activity",
  "file_object",
] as const;

// Tables whose rows belong to a row of another table: the column and that
// table, followed until one names its project.
export const childTables = [
  ["specification_revision", "work_item_id", "work_item"],
  ["specification_commit", "work_item_id", "work_item"],
  ["specification_branch", "work_item_id", "work_item"],
  ["specification_pull_request", "work_item_id", "work_item"],
  ["specification_draft", "work_item_id", "work_item"],
  ["pull_request_review", "work_item_id", "work_item"],
  ["review", "work_item_id", "work_item"],
  ["review_assignment", "review_id", "review"],
  ["suggestion", "work_item_id", "work_item"],
  ["suggestion_reviewer", "work_item_id", "work_item"],
  ["suggestion_decision", "work_item_id", "work_item"],
  ["thread", "work_item_id", "work_item"],
  ["thread_message", "thread_id", "thread"],
  ["approval", "work_item_id", "work_item"],
  ["readiness_sign_off", "work_item_id", "work_item"],
  ["done_sign_off", "work_item_id", "work_item"],
  ["ai_run", "work_item_id", "work_item"],
  ["claim_question", "work_item_id", "work_item"],
  ["code_write", "work_item_id", "work_item"],
  ["work_item_page_attachment", "work_item_id", "work_item"],
  ["work_item_relation", "from_id", "work_item"],
  ["work_item_relation", "to_id", "work_item"],
  ["file_object", "work_item_id", "work_item"],
  ["file_object", "channel_id", "channel"],
  ["file_object", "page_id", "page"],
  ["iteration_event", "iteration_id", "iteration"],
  ["channel_message", "channel_id", "channel"],
  ["channel_message_revision", "message_id", "channel_message"],
  ["channel_mirror", "channel_id", "channel"],
  ["channel_external_link", "channel_id", "channel"],
  ["channel_promotion", "work_item_id", "work_item"],
  ["page", "space_id", "space"],
  ["page_commit", "page_id", "page"],
  ["page_branch", "page_id", "page"],
  ["page_pull_request", "page_id", "page"],
  ["page_pull_request_review", "pull_request_id", "page_pull_request"],
  ["page_thread", "page_id", "page"],
  ["page_thread_message", "thread_id", "page_thread"],
  ["page_activity", "page_id", "page"],
  ["space_draft", "page_id", "page"],
  ["agent_memory_note", "session_id", "agent_session"],
  ["agent_approval", "session_id", "agent_session"],
  ["session_file", "session_id", "agent_session"],
  ["session_attempt", "session_id", "agent_session"],
  ["agent_responsibility_firing", "responsibility_id", "agent_responsibility"],
  ["intelligence_context_version", "entry_id", "intelligence_context_entry"],
  // A team's context names the team alone.
  ["intelligence_context_entry", "team_id", "team"],
] as const;

const nameProject: ReadonlySet<string> = new Set(projectTables);

export type NamedProject = {
  id: string;
  projectId: string;
  // It does not exist for this person.
  hidden: boolean;
};

// The members-only projects these ids belong to.
export const membersOnlyProjectsOfIds = (
  db: Database | Tx,
  organizationId: string,
  ids: readonly string[],
  userId: string,
) => projectsOfIds(db, organizationId, ids, userId);

// The project a record is about: the first that any of these ids belongs to,
// whoever it is open to.
export async function projectOfIds(
  db: Database | Tx,
  organizationId: string,
  ids: readonly string[],
) {
  const found = await projectsOfIds(db, organizationId, ids, null);
  for (const id of ids) {
    const project = found.find((n) => n.id === id);
    if (project) return project.projectId;
  }
  return null;
}

// From a table to the one that names the project, `t0` being the first.
function pathOf([, column, parent]: (typeof childTables)[number]) {
  const joins: string[] = [];
  let step: string = parent;
  let by: string = column;
  for (let depth = 1; ; depth++) {
    joins.push(
      `join "${step}" t${depth} on t${depth}.organization_id = $1 and t${depth}.id = t${depth - 1}.${by}`,
    );
    if (nameProject.has(step))
      return { joins: joins.join(" "), last: `t${depth}` };
    const next = childTables.find(([child]) => child === step);
    if (!next) throw new Error(`${step} names no project.`);
    [, by, step] = next;
  }
}

// Rows whose key is one of these kinds with one of the ids.
const named = (kinds: string[]) =>
  `key = any(select kind || ':' || id from unnest(array[${kinds.map((kind) => `'${kind}'`).join(", ")}]) kind, unnest($2::text[]) id)`;

// One statement for every table, its text written once: $1 the organization,
// $2 the ids, $3 the person, $4 the project a session is held to. Members-
// only projects come first; without any, no table is read.
const statement = (everyProject: boolean) => `
  with apart as materialized (
    select p.id, ${
      everyProject
        ? "($3::text is not null or $4::text is not null)"
        : `not ${projectReadableText("p.id", { organization: "$1", viewer: "$3", viewerProject: "$4" })}`
    } as hidden
    from project p
    where p.organization_id = $1
      ${everyProject ? "" : "and p.visibility = 'members'"}
  )
  select n.id, min(n.project_id) as project_id,
    case when bool_or(n.shared) then bool_and(a.hidden)
      else bool_or(a.hidden) end as hidden
  from (${[
    "select a.id, a.id as project_id, false as shared from apart a where a.id = any($2::text[])",
    ...projectTables.map(
      (table) =>
        `select t0.id, t0.project_id, false from "${table}" t0 where t0.organization_id = $1 and t0.id = any($2::text[])`,
    ),
    ...childTables.map((child) => {
      const { joins, last } = pathOf(child);
      return `select t0.id, ${last}.project_id, false from "${child[0]}" t0 ${joins} where t0.organization_id = $1 and t0.id = any($2::text[])`;
    }),
    `select v.id, t.project_id, false from intelligence_context_version v
        join intelligence_context_entry c on c.organization_id = $1 and c.id = v.entry_id
        join team t on t.organization_id = $1 and t.id = c.team_id
        where v.organization_id = $1 and v.id = any($2::text[])`,
    `select c.id, l.project_id, true from connector c
        cross join unnest(c.project_ids) l(project_id)
        where c.organization_id = $1 and c.id = any($2::text[])
          and not exists (select 1 from project o
            where o.organization_id = $1 and o.id = any(c.project_ids)
              and o.visibility = 'organization')`,
    // Limited to agents that all work in such projects alone.
    `select c.id, e.project_id, true from connector c
        cross join unnest(c.agent_ids) l(agent_id)
        join factory_entity f on f.organization_id = $1 and f.key = 'agent:' || l.agent_id
        join entity_scope e on e.organization_id = $1 and e.key = f.scope_key
        where c.organization_id = $1 and c.id = any($2::text[])
          and not exists (select 1 from unnest(c.agent_ids) o(agent_id)
            join factory_entity w on w.organization_id = $1 and w.key = 'agent:' || o.agent_id
            where w.scope_key is null)`,
    `select r.id, e.project_id, true from (
        select split_part(key, ':', 2) as id, scope_key from factory_entity
        where organization_id = $1 and scope_key is not null and ${named(["agent", "session", "responsibility"])}
        union all
        select split_part(key, ':', 2), scope_key from code_entity
        where organization_id = $1 and scope_key is not null and ${named(["codeRepository", "codePullRequest", "codeIssue", "codeWrite"])}
        union all
        select n.id, f.scope_key from agent_memory_note n
        join factory_entity f on f.organization_id = $1 and f.key = 'agent:' || n.agent_id
        where n.organization_id = $1 and n.id = any($2::text[]) and f.scope_key is not null
      ) r join entity_scope e on e.organization_id = $1 and e.key = r.scope_key`,
  ].join("\n    union all ")}) n
  join apart a on a.id = n.project_id
  group by n.id`;
// Written at the first use: this module and `project-access.ts` load each
// other (through the audit log).
let written: { everyProject: string; membersOnly: string } | undefined;
const statements = () =>
  (written ??= {
    everyProject: statement(true),
    membersOnly: statement(false),
  });

async function projectsOfIds(
  db: Database | Tx,
  organizationId: string,
  ids: readonly string[],
  userId: string | null,
): Promise<NamedProject[]> {
  if (!ids.length) return [];
  const rows = await sendStatement<{
    id: string;
    project_id: string;
    hidden: boolean;
  }>(db, statements()[userId ? "membersOnly" : "everyProject"], [
    organizationId,
    [...ids],
    userId,
    userId ? viewerValues(userId).viewerProject : null,
  ]);
  return rows.map((row) => ({
    id: row.id,
    projectId: row.project_id,
    hidden: row.hidden,
  }));
}

// Fields that hold no reference to a row: the organization, retry keys, and
// written content, whose references are resolved where it is read.
const skipped = new Set([
  "organizationId",
  "mutationId",
  "clientMessageId",
  "requestId",
  "content",
  "markdown",
]);
const holdsIds = /^(id|ids|.+(Id|Ids))$/;
const MAX_ID = 160;

// Every id the input names, at any depth.
export function idsIn(input: unknown): string[] {
  const found = new Set<string>();
  const walk = (value: unknown, named: boolean) => {
    if (typeof value === "string") {
      if (named && value && value.length <= MAX_ID) found.add(value);
    } else if (Array.isArray(value)) {
      for (const each of value) walk(each, named);
    } else if (value && typeof value === "object") {
      for (const [key, each] of Object.entries(value))
        if (!skipped.has(key)) walk(each, holdsIds.test(key));
    }
  };
  walk(input, false);
  return [...found];
}

function replaceIds(input: unknown, ids: ReadonlyMap<string, string>) {
  const walk = (value: unknown, named: boolean): unknown => {
    if (typeof value === "string")
      return named ? (ids.get(value) ?? value) : value;
    if (Array.isArray(value)) return value.map((each) => walk(each, named));
    if (value && typeof value === "object" && !(value instanceof Date))
      return Object.fromEntries(
        Object.entries(value).map(([key, each]) => [
          key,
          skipped.has(key) ? each : walk(each, holdsIds.test(key)),
        ]),
      );
    return value;
  };
  return walk(input, false);
}

function putBack<V>(answer: V, ids: ReadonlyMap<string, string>): V {
  const walk = (value: unknown): unknown => {
    if (typeof value === "string")
      return [...ids].reduce(
        (words, [given, unknown]) => words.replaceAll(unknown, given),
        value,
      );
    if (Array.isArray(value)) return value.map(walk);
    if (
      value &&
      typeof value === "object" &&
      Object.getPrototypeOf(value) === Object.prototype
    )
      return Object.fromEntries(
        Object.entries(value).map(([key, each]) => [walk(key), walk(each)]),
      );
    return value;
  };
  return walk(answer) as V;
}

// The caller's input as it stands for this person: what belongs to a project
// that does not exist for them is an id nobody ever had. `restore` puts the
// ids they gave back in what they are answered. `projectId`: the members-only
// project of theirs it names; a hidden one is not said, as no unknown id is.
export async function withoutHidden<T>(
  db: Database | Tx,
  userId: string,
  organizationId: string,
  input: T,
): Promise<{
  input: T;
  projectId: string | null;
  restore: <V>(answer: V) => V;
}> {
  const found = await membersOnlyProjectsOfIds(
    db,
    organizationId,
    idsIn(input),
    userId,
  );
  const hidden = new Map(
    found
      .filter((n) => n.hidden)
      .map((n) => [n.id, crypto.randomUUID() as string]),
  );
  return {
    input: hidden.size ? (replaceIds(input, hidden) as T) : input,
    projectId: found.find((n) => !n.hidden)?.projectId ?? null,
    restore: (answer) => (hidden.size ? putBack(answer, hidden) : answer),
  };
}
