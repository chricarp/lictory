import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { organization, user } from "@lictory/core/db/auth-schema";
// Circular with domain-schema; referenced only inside a lazy foreign key.
import { project } from "@lictory/core/db/domain-schema";

// A saved view: a name and an item list's query string in one project,
// owned by the person who saved it, personal or shared with the project
// (docs/internals/saved-views.md). Synchronized directly (`lictory_zero`):
// the `savedViews` query returns my own views and the shared views of my
// organization, so a personal view never reaches anyone else. Written only
// by ordinary commands (domain/saved-views.ts). Nothing here is a
// credential or private configuration.
export const savedView = pgTable(
  "saved_view",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    projectId: text("project_id").notNull(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    // The list's URL query (`status=started&sort=priority`), stored as
    // data: it is parsed by the list's own URL parser when opened.
    query: text("query").notNull(),
    shared: boolean("shared").default(false).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [
    index("saved_view_project_idx").on(t.organizationId, t.projectId),
    foreignKey({
      columns: [t.organizationId, t.projectId],
      foreignColumns: [project.organizationId, project.id],
    }).onDelete("restrict"),
    check(
      "saved_view_name_length",
      sql`char_length(${t.name}) between 1 and 80`,
    ),
    check("saved_view_query_length", sql`char_length(${t.query}) <= 2000`),
  ],
);
