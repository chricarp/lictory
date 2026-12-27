import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import type { Part } from "@lictory/core/contracts/parts";
import * as s from "@lictory/core/db/schema";

// The condition that an organization uses a part, for background work and
// reads that span organizations (docs/internals/parts.md). `organizationId`
// is the column naming the organization. No row means every part is on.
export function partOn(organizationId: SQLWrapper, part: Part): SQL {
  const off =
    part === "work"
      ? sql`not ${s.organizationParts.work}`
      : sql`not ${s.organizationParts.factory}`;
  return sql`not exists (select 1 from ${s.organizationParts}
    where ${s.organizationParts.organizationId} = ${organizationId} and ${off})`;
}
