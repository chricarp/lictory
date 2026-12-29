import {
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { organization } from "@lictory/core/db/auth-schema";

// Explicit, versioned read projections replicated to browsers by Zero. Every
// domain writer maintains these rows in the same transaction as its domain
// writes (see docs/internals/synchronization.md). `data` holds a protocol
// projection (an Entity, the organization Directory or its public profile),
// never a raw domain row: secrets and private configuration cannot reach it.
//
// `key` is `${type}:${id}`. A NULL `work_item_id` marks an organization-level
// list row (projects, work item summaries, labels, milestones, relations,
// directory, organization profile); otherwise the row belongs
// to that work item's history, which clients load on demand.
export const syncEntity = pgTable(
  "sync_entity",
  {
    key: text("key").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    // Who receives the row: readers of this project (every member of the
    // organization when null), and, for a row that also names another
    // project (a relation between two), readers of that one as well.
    projectId: text("project_id"),
    otherProjectId: text("other_project_id"),
    workItemId: text("work_item_id"),
    type: text("type").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("sync_entity_scope_idx").on(t.organizationId, t.workItemId, t.type),
  ],
);

// What several projects share: agents, repositories, pull requests and issues
// (`factory_entity`, `code_entity`). Such a row says what everyone may know;
// each members-only project it concerns has a row here with what only that
// project's readers may (docs/internals/project-access.md#shared-rows). An
// entity whose `scope_key` is set exists only for readers of a project listed
// under that key.
export const entityScope = pgTable(
  "entity_scope",
  {
    // The key of the entity (`agent:…`, `codeRepository:…`).
    key: text("key").notNull(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    projectId: text("project_id").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.key, t.projectId] }),
    index("entity_scope_project_idx").on(t.organizationId, t.projectId),
  ],
);
