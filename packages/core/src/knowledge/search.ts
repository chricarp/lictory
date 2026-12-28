import { and, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import * as s from "@lictory/core/db/schema";
import type { Tx } from "@lictory/core/domain/service";
import {
  projectReadable,
  rowReadable,
} from "@lictory/core/domain/project-access";
import { searchWords } from "@lictory/core/knowledge/snippet";
import { parseIdentifier } from "@lictory/core/lib/work-items";

// Content searches behind searchKnowledge and searchProductKnowledge
// (docs/internals/spaces.md#search-and-product-knowledge). Every function runs
// inside the caller's read-only snapshot, after the caller checked the
// person's organization membership, and returns at most `limit` rows ranked
// title matches first, then most recent. A text matches when it holds every
// word of the query, in any order: a case-insensitive substring match with
// LIKE wildcards taken literally; the trigram indexes on page commits and
// specification revisions make it fast.

export type SearchScope = {
  organizationId: string;
  // Who searches: only the projects they read are searched.
  userId: string;
  projectId?: string;
  // Trimmed; empty matches everything (most recent first).
  query: string;
  limit: number;
  // A following batch: the rows after this position (same order).
  after?: SearchCursor;
};

// A position in a search's order (title matches first, then newest, then
// id): every returned row carries its own, and the last row's starts the
// next batch. The next batch begins strictly after it by value rather than
// by count, so rows published, recorded or archived in between never repeat
// or push others out of what follows, and there is no depth limit. `at` is
// the ordering timestamp as PostgreSQL prints it (microseconds survive the
// round trip).
export type SearchCursor = { title: boolean; at: string; id: string };

// Rows after `c` in the order (title desc, at desc, id desc).
function after(
  c: SearchCursor | undefined,
  title: SQL,
  at: SQL | AnyPgColumn,
  id: SQL | AnyPgColumn,
): SQL | undefined {
  if (!c) return undefined;
  const position = sql`(${at}, ${id}) < (${c.at}::timestamp, ${c.id}::text)`;
  return c.title
    ? sql`(not (${title}) or ${position})`
    : sql`(not (${title}) and ${position})`;
}

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

// Markdown escapes these characters (the page serializer and the rich
// editor's Markdown output), so `refund_limit` is stored as `refund\_limit`.
const markdownEscaped = (text: string) =>
  text.replace(/([\\`*_{}[\]<>|])/g, "\\$1");

const holds = (column: AnyPgColumn | SQL, text: string) =>
  sql`${column} ilike ${`%${escapeLike(text)}%`}`;

function matches(
  column: AnyPgColumn | SQL,
  query: string,
  markdown = false,
): SQL {
  const words = searchWords(query).map((word) => {
    const escaped = markdownEscaped(word);
    return markdown && escaped !== word
      ? sql`(${holds(column, word)} or ${holds(column, escaped)})`
      : holds(column, word);
  });
  return words.length ? sql`(${sql.join(words, sql` and `)})` : sql`true`;
}

// About 900 characters of `column` around the first occurrence of the
// query, else of its first word (or their Markdown-escaped form): enough for
// an excerpt, without reading whole documents for a list of results.
function around(column: AnyPgColumn, query: string): SQL<string> {
  if (!query) return sql<string>`left(${column}, 900)`;
  const needles = new Set(
    [query, searchWords(query)[0] ?? query].flatMap((text) => [
      text,
      markdownEscaped(text),
    ]),
  );
  const position = sql`coalesce(${sql.join(
    [...needles].map(
      (text) => sql`nullif(strpos(lower(${column}), lower(${text})), 0)`,
    ),
    sql`, `,
  )}, 1)`;
  return sql<string>`substring(${column} from greatest(1, ${position} - 300) for 900)`;
}

// ------------------------------------------------------------------ pages

export type PublishedPageRow = {
  pageId: string;
  spaceId: string;
  spaceName: string;
  spaceSlug: string;
  publishing: "direct" | "reviewed";
  commitId: string;
  title: string;
  titleMatch: boolean;
  publishedAt: Date;
  authorId: string;
  approverIds: string[];
  pullRequestId: string | null;
  cursor: SearchCursor;
  // Main's first-parent position of the commit: what readers call
  // "version N".
  version: number;
  // Titles of the pages above it, from the top of the space.
  path: string[];
  excerpt: string;
  content?: Record<string, unknown>;
};

// Published pages the person can read: the head commit of main of every
// page that is not archived (nor under an archived page) in a space that is
// not archived and that the person reads (`space_reader`, with a current
// organization membership, as spaceAccess checks). Restricted spaces count
// only for their named readers. Branches, pull requests and live drafts are
// never searched. `projectId` narrows to spaces homed in that project (or
// one of its teams).
export async function searchPublishedPages(
  tx: Tx,
  scope: SearchScope & { withDocument?: boolean },
): Promise<PublishedPageRow[]> {
  const org = scope.organizationId;
  const titleMatch = scope.query
    ? sql<boolean>`${matches(s.pageCommit.title, scope.query)}`
    : sql<boolean>`false`;
  const found = await tx
    .select({
      pageId: s.page.id,
      spaceId: s.space.id,
      spaceName: s.space.name,
      spaceSlug: s.space.slug,
      publishing: s.space.publishing,
      commitId: s.pageCommit.id,
      title: s.pageCommit.title,
      titleMatch,
      publishedAt: s.pageCommit.createdAt,
      authorId: s.pageCommit.authorId,
      approverIds: s.pageCommit.approverIds,
      pullRequestId: s.pageCommit.pullRequestId,
      cursorAt: sql<string>`${s.pageCommit.createdAt}::text`,
    })
    .from(s.pageBranch)
    .innerJoin(
      s.page,
      and(
        eq(s.page.organizationId, org),
        eq(s.page.id, s.pageBranch.pageId),
        isNull(s.page.archivedAt),
      ),
    )
    .innerJoin(
      s.space,
      and(
        eq(s.space.organizationId, org),
        eq(s.space.id, s.page.spaceId),
        isNull(s.space.archivedAt),
      ),
    )
    .innerJoin(
      s.spaceReader,
      and(
        eq(s.spaceReader.organizationId, org),
        eq(s.spaceReader.spaceId, s.space.id),
        eq(s.spaceReader.userId, scope.userId),
      ),
    )
    // space_reader can lag a membership removal (see spaces/access.ts).
    .innerJoin(
      s.member,
      and(eq(s.member.organizationId, org), eq(s.member.userId, scope.userId)),
    )
    .innerJoin(
      s.pageCommit,
      and(
        eq(s.pageCommit.organizationId, org),
        eq(s.pageCommit.pageId, s.page.id),
        eq(s.pageCommit.id, s.pageBranch.headCommitId),
      ),
    )
    .where(
      and(
        eq(s.pageBranch.organizationId, org),
        eq(s.pageBranch.isMain, true),
        isNull(s.pageBranch.deletedAt),
        rowReadable(scope.userId, org, s.space.projectId),
        scope.projectId ? eq(s.space.projectId, scope.projectId) : undefined,
        // Archiving a page hides its subtree.
        sql`${s.page.id} not in (
          with recursive hidden(id) as (
            select h.id from page h
            where h.organization_id = ${org} and h.archived_at is not null
            union
            select c.id from page c join hidden on c.parent_id = hidden.id
            where c.organization_id = ${org}
          )
          select id from hidden)`,
        scope.query
          ? or(
              matches(s.pageCommit.title, scope.query),
              matches(s.pageCommit.markdown, scope.query, true),
            )
          : undefined,
        after(scope.after, titleMatch, s.pageCommit.createdAt, s.page.id),
      ),
    )
    .orderBy(
      ...(scope.query ? [desc(titleMatch)] : []),
      desc(s.pageCommit.createdAt),
      desc(s.page.id),
    )
    .limit(scope.limit);
  if (!found.length) return [];
  const commitIds = found.map((f) => f.commitId);
  const pageIds = found.map((f) => f.pageId);
  const [bodies, versions, ancestors] = await Promise.all([
    tx
      .select({
        id: s.pageCommit.id,
        excerpt: sql<string>`left(${s.pageCommit.markdown}, 4000)`,
        ...(scope.withDocument ? { content: s.pageCommit.content } : {}),
      })
      .from(s.pageCommit)
      .where(
        and(
          eq(s.pageCommit.organizationId, org),
          inArray(s.pageCommit.id, commitIds),
        ),
      ),
    commitVersions(tx, org, commitIds),
    pageAncestors(tx, org, pageIds),
  ]);
  const body = new Map(bodies.map((b) => [b.id, b]));
  return found.map(({ cursorAt, ...f }) => ({
    ...f,
    cursor: { title: Boolean(f.titleMatch), at: cursorAt, id: f.pageId },
    version: versions.get(f.commitId) ?? 1,
    path: ancestors.get(f.pageId) ?? [],
    excerpt: body.get(f.commitId)?.excerpt ?? "",
    content: (body.get(f.commitId) as { content?: Record<string, unknown> })
      ?.content,
  }));
}

// Version numbers count main's first-parent chain, as the page history
// does: the first commit is version 1.
export async function commitVersions(tx: Tx, org: string, commitIds: string[]) {
  const rows = await tx.execute<{ head: string; version: number }>(sql`
    with recursive chain(head, next, n) as (
      select c.id, c.parent_ids[1], 1 from page_commit c
      where c.organization_id = ${org}
        and c.id in (${sql.join(
          commitIds.map((id) => sql`${id}`),
          sql`, `,
        )})
      union all
      select chain.head, p.parent_ids[1], chain.n + 1
      from chain join page_commit p
        on p.organization_id = ${org} and p.id = chain.next
    )
    select head, max(n)::int as version from chain group by head
  `);
  return new Map(rows.map((r) => [r.head, Number(r.version)]));
}

// The published titles of each page's ancestors, from the top. Ancestors
// are in the same space, so whoever reads the page reads them.
async function pageAncestors(tx: Tx, org: string, pageIds: string[]) {
  const rows = await tx.execute<{
    page: string;
    ancestor: string;
    depth: number;
  }>(sql`
    with recursive up(page, ancestor, depth) as (
      select p.id, p.parent_id, 1 from page p
      where p.organization_id = ${org}
        and p.id in (${sql.join(
          pageIds.map((id) => sql`${id}`),
          sql`, `,
        )})
        and p.parent_id is not null
      union all
      select up.page, q.parent_id, up.depth + 1
      from up join page q on q.organization_id = ${org} and q.id = up.ancestor
      where q.parent_id is not null and up.depth < 50
    )
    select page, ancestor, depth from up
  `);
  const out = new Map<string, string[]>();
  if (!rows.length) return out;
  const titles = new Map(
    (
      await tx
        .select({ pageId: s.pageBranch.pageId, title: s.pageCommit.title })
        .from(s.pageBranch)
        .innerJoin(
          s.pageCommit,
          and(
            eq(s.pageCommit.organizationId, org),
            eq(s.pageCommit.id, s.pageBranch.headCommitId),
          ),
        )
        .where(
          and(
            eq(s.pageBranch.organizationId, org),
            eq(s.pageBranch.isMain, true),
            inArray(s.pageBranch.pageId, [
              ...new Set(rows.map((r) => r.ancestor)),
            ]),
          ),
        )
    ).map((r) => [r.pageId, r.title]),
  );
  const byPage = new Map<string, { ancestor: string; depth: number }[]>();
  for (const r of rows)
    byPage.set(r.page, [
      ...(byPage.get(r.page) ?? []),
      { ancestor: r.ancestor, depth: Number(r.depth) },
    ]);
  for (const [page, list] of byPage)
    out.set(
      page,
      list
        .sort((a, b) => b.depth - a.depth)
        .map((a) => titles.get(a.ancestor) ?? "Untitled"),
    );
  return out;
}

// ------------------------------------------------------------- work items

// Unarchived work items of unarchived projects the person reads whose title or current specification (the latest
// revision on main) matches, and the item whose key was typed. Branches and
// unmerged proposals are not searched.
//
// Matching revisions are found first and then kept only when they are their
// item's latest, so the trigram index on revision content can find them
// without reading every item's specification.
export async function searchWorkItems(tx: Tx, scope: SearchScope) {
  const org = scope.organizationId;
  const key = parseIdentifier(scope.query);
  const matched = scope.query
    ? sql`
      select w.id, true as title_match from work_item w
      where w.organization_id = ${org} and ${matches(sql`w.title`, scope.query)}
      ${
        key
          ? sql`union all
      select w.id, true from work_item w
      join project k on k.organization_id = ${org} and k.id = w.project_id
      where w.organization_id = ${org}
        and k.key = ${key.key} and w.number = ${key.number}`
          : sql``
      }
      union all
      select r.work_item_id, false from specification_revision r
      where r.organization_id = ${org}
        and ${matches(sql`r.content`, scope.query, true)}
        and not exists (
          select 1 from specification_revision n
          where n.organization_id = ${org}
            and n.work_item_id = r.work_item_id and n.number > r.number
        )`
    : sql`select w.id, false as title_match from work_item w
      where w.organization_id = ${org}`;
  // Items are ordered by their last change: one edited between two batches
  // moves ahead of the cursor and is not shown twice.
  const found = await tx.execute<{
    id: string;
    revision_id: string | null;
    title_match: boolean;
    cursor_at: string;
  }>(sql`
    with matched(id, title_match) as (${matched}),
    grouped as (
      select w.id, w.updated_at, bool_or(m.title_match) as title_match
      from matched m
      join work_item w on w.organization_id = ${org} and w.id = m.id
      join project p on p.organization_id = ${org} and p.id = w.project_id
      where w.archived_at is null
        and p.archived_at is null
        and ${projectReadable(scope.userId, org, sql`p.id`)}
        ${scope.projectId ? sql`and w.project_id = ${scope.projectId}` : sql``}
      group by w.id, w.updated_at
    )
    select g.id, g.title_match, g.updated_at::text as cursor_at,
      (select l.id from specification_revision l
        where l.organization_id = ${org} and l.work_item_id = g.id
        order by l.number desc limit 1) as revision_id
    from grouped g
    where ${after(scope.after, sql`g.title_match`, sql`g.updated_at`, sql`g.id`) ?? sql`true`}
    order by g.title_match desc, g.updated_at desc, g.id desc
    limit ${scope.limit}
  `);
  if (!found.length) return [];
  const revisionIds = found.flatMap((f) =>
    f.revision_id ? [f.revision_id] : [],
  );
  const [items, revisions] = await Promise.all([
    tx
      .select({
        id: s.workItem.id,
        title: s.workItem.title,
        number: s.workItem.number,
        projectId: s.project.id,
        projectKey: s.project.key,
        refinementState: s.workItem.refinementState,
        updatedAt: s.workItem.updatedAt,
      })
      .from(s.workItem)
      .innerJoin(
        s.project,
        and(
          eq(s.project.organizationId, org),
          eq(s.project.id, s.workItem.projectId),
        ),
      )
      .where(
        and(
          eq(s.workItem.organizationId, org),
          inArray(
            s.workItem.id,
            found.map((f) => f.id),
          ),
        ),
      ),
    revisionIds.length
      ? tx
          .select({
            id: s.specificationRevision.id,
            number: s.specificationRevision.number,
            window: around(s.specificationRevision.content, scope.query),
          })
          .from(s.specificationRevision)
          .where(
            and(
              eq(s.specificationRevision.organizationId, org),
              inArray(s.specificationRevision.id, revisionIds),
            ),
          )
      : Promise.resolve([]),
  ]);
  const item = new Map(items.map((i) => [i.id, i]));
  const revision = new Map(revisions.map((r) => [r.id, r]));
  return found.map((f) => {
    const r = f.revision_id ? revision.get(f.revision_id) : undefined;
    return {
      ...item.get(f.id)!,
      titleMatch: Boolean(f.title_match),
      cursor: {
        title: Boolean(f.title_match),
        at: f.cursor_at,
        id: f.id,
      } satisfies SearchCursor,
      revisionId: r?.id ?? null,
      revisionNumber: r?.number ?? null,
      window: r?.window ?? "",
    };
  });
}

// -------------------------------------------- decisions and agreements

// Archived work items, like archived projects, are withdrawn from active
// product knowledge together with the decisions recorded on them. Restoring the
// item restores them; nothing is deleted.
export function searchDecisions(tx: Tx, q: SearchScope) {
  const titleMatch = q.query
    ? sql<boolean>`${matches(s.decision.title, q.query)}`
    : sql<boolean>`false`;
  return tx
    .select({
      id: s.decision.id,
      title: s.decision.title,
      excerpt: sql<string>`left(${s.decision.body}, 4000)`,
      window: around(s.decision.body, q.query),
      titleMatch,
      workItemId: s.decision.workItemId,
      revisionId: s.decision.revisionId,
      revisionNumber: s.specificationRevision.number,
      projectKey: s.project.key,
      number: s.workItem.number,
      authorId: s.decision.authorId,
      sourceThreadId: s.decision.sourceThreadId,
      createdAt: s.decision.createdAt,
      cursorAt: sql<string>`${s.decision.createdAt}::text`,
    })
    .from(s.decision)
    .innerJoin(
      s.project,
      and(
        eq(s.project.organizationId, q.organizationId),
        eq(s.project.id, s.decision.projectId),
      ),
    )
    .innerJoin(
      s.workItem,
      and(
        eq(s.workItem.organizationId, q.organizationId),
        eq(s.workItem.id, s.decision.workItemId),
      ),
    )
    .innerJoin(
      s.specificationRevision,
      and(
        eq(s.specificationRevision.organizationId, q.organizationId),
        eq(s.specificationRevision.id, s.decision.revisionId),
      ),
    )
    .where(
      and(
        eq(s.decision.organizationId, q.organizationId),
        isNull(s.decision.archivedAt),
        isNull(s.workItem.archivedAt),
        isNull(s.project.archivedAt),
        projectReadable(q.userId, q.organizationId, s.project.id),
        q.projectId ? eq(s.decision.projectId, q.projectId) : undefined,
        q.query
          ? or(
              matches(s.decision.title, q.query),
              matches(s.decision.body, q.query, true),
            )
          : undefined,
        after(q.after, titleMatch, s.decision.createdAt, s.decision.id),
      ),
    )
    .orderBy(
      ...(q.query ? [desc(titleMatch)] : []),
      desc(s.decision.createdAt),
      desc(s.decision.id),
    )
    .limit(q.limit)
    .then((rows) =>
      rows.map(({ cursorAt, ...d }) => ({
        ...d,
        cursor: {
          title: Boolean(d.titleMatch),
          at: cursorAt,
          id: d.id,
        } satisfies SearchCursor,
      })),
    );
}

// Each unarchived work item contributes at most two candidate revisions: its
// recorded delivered revision and, while it is ready, its latest revision when
// that revision holds a granted approval. Candidates are found from work items
// (one index probe for the latest revision each) and only their text is
// matched, so the cost follows the number of items rather than the length of
// their revision history.
//
// The match is computed inside a MATERIALIZED CTE on purpose: PostgreSQL cannot
// estimate ILIKE selectivity, and as a plain filter it would push the match
// down to a scan of every historical revision before the candidate join.
export async function searchSpecifications(tx: Tx, q: SearchScope) {
  const org = q.organizationId;
  const matched = q.query
    ? sql`(${matches(sql`r.title`, q.query)} or ${matches(sql`r.content`, q.query, true)})`
    : sql`true`;
  const titleMatch = q.query ? matches(sql`r.title`, q.query) : sql`false`;
  const found = await tx.execute<{
    id: string;
    delivered: boolean;
    title_match: boolean;
    cursor_at: string;
  }>(sql`
    with candidate as materialized (
      select r.id, r.created_at,
        r.id is not distinct from w.delivered_revision_id as delivered,
        ${matched} as matches,
        ${titleMatch} as title_match
      from work_item w
      join project p on p.organization_id = ${org} and p.id = w.project_id
      left join lateral (
        select l.id from specification_revision l
        where l.organization_id = ${org} and l.work_item_id = w.id
          and w.refinement_state = 'ready'
        order by l.number desc
        limit 1
      ) latest on true
      join specification_revision r
        on r.organization_id = ${org} and r.work_item_id = w.id
        and r.id in (w.delivered_revision_id, latest.id)
      where w.organization_id = ${org}
        and w.archived_at is null
        and p.archived_at is null
        and ${projectReadable(q.userId, org, sql`p.id`)}
        ${q.projectId ? sql`and w.project_id = ${q.projectId}` : sql``}
        -- Provider status describes an issue, not which specification
        -- revision was implemented: only the recorded delivered revision
        -- counts as delivered, and anything else needs a granted approval.
        and (
          r.id = w.delivered_revision_id
          or exists (
            select 1 from approval a
            where a.organization_id = ${org} and a.revision_id = r.id
              and a.status = 'granted'
          )
        )
    )
    select id, delivered, title_match, created_at::text as cursor_at
    from candidate
    where matches
      and ${after(q.after, sql`title_match`, sql`created_at`, sql`id`) ?? sql`true`}
    order by title_match desc, created_at desc, id desc
    limit ${q.limit}
  `);
  if (!found.length) return [];
  const rows = await tx
    .select({
      id: s.specificationRevision.id,
      title: s.specificationRevision.title,
      excerpt: sql<string>`left(${s.specificationRevision.content}, 4000)`,
      window: around(s.specificationRevision.content, q.query),
      workItemId: s.workItem.id,
      revisionNumber: s.specificationRevision.number,
      projectKey: s.project.key,
      number: s.workItem.number,
      authorId: s.specificationRevision.authorId,
      createdAt: s.specificationRevision.createdAt,
    })
    .from(s.specificationRevision)
    .innerJoin(
      s.workItem,
      and(
        eq(s.workItem.organizationId, org),
        eq(s.workItem.id, s.specificationRevision.workItemId),
      ),
    )
    .innerJoin(
      s.project,
      and(
        eq(s.project.organizationId, org),
        eq(s.project.id, s.workItem.projectId),
      ),
    )
    .where(
      and(
        eq(s.specificationRevision.organizationId, org),
        inArray(
          s.specificationRevision.id,
          found.map((f) => f.id),
        ),
      ),
    );
  const byId = new Map(rows.map((r) => [r.id, r]));
  return found.map((f) => ({
    ...byId.get(f.id)!,
    delivered: Boolean(f.delivered),
    titleMatch: Boolean(f.title_match),
    cursor: {
      title: Boolean(f.title_match),
      at: f.cursor_at,
      id: f.id,
    } satisfies SearchCursor,
  }));
}
