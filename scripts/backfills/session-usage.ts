// After activation, copies what earlier releases counted on each session
// (`agent_session.usage`) to the records and sums that Usage reads, in short,
// resumable transactions. A session is copied once, on the day it began: the
// earlier reports have no date of their own.
import "dotenv/config";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as s from "@lictory/core/db/schema";
import { resolveMigrationConnection } from "@lictory/core/db/migration-safety";
import { factoryWrite } from "@lictory/core/factory/store";

const client = postgres(resolveMigrationConnection(process.env).url, {
  max: 1,
});
const db = drizzle(client, { schema: s });
try {
  for (const { id } of await db
    .select({ id: s.organization.id })
    .from(s.organization)) {
    let after: string | null = "";
    while (after !== null) {
      const from: string = after;
      const [batch] = await factoryWrite(db, id, (tx) =>
        tx.execute<{ last: string | null }>(sql`
          with batch as (
            select * from agent_session
            where organization_id = ${id} and id > ${from}
              and jsonb_typeof(usage) = 'object'
            order by id limit 200
          ), records as (
            insert into usage_record (id, organization_id, purpose, project_id,
              agent_id, session_id, requested_by_id, model, source,
              input_tokens, output_tokens, cost_micro_usd, created_at)
            select 'legacy:' || a.id || ':' || r.key, a.organization_id,
              'legacy', a.project_id, a.agent_id, a.id, a.requested_by_id,
              r.value->>'model', 'harness', (r.value->>'inputTokens')::bigint,
              (r.value->>'outputTokens')::bigint,
              round((r.value->>'costUsd')::numeric * 1000000), a.created_at
            from batch a cross join lateral jsonb_each(a.usage) r
            on conflict (id) do nothing
            returning *
          ), sums as (
            insert into usage_total as t (organization_id, day, purpose,
              project_id, agent_id, requested_by_id, model, source, input_tokens,
              output_tokens, cost_micro_usd, calls, unpriced)
            select organization_id, (created_at at time zone 'utc')::date,
              purpose, project_id, agent_id, requested_by_id, model, source,
              sum(input_tokens), sum(output_tokens),
              coalesce(sum(cost_micro_usd), 0), count(*),
              count(*) filter (where cost_micro_usd is null)
            from records group by 1, 2, 3, 4, 5, 6, 7, 8
            on conflict on constraint usage_total_dimensions do update set
              input_tokens = t.input_tokens + excluded.input_tokens,
              output_tokens = t.output_tokens + excluded.output_tokens,
              cost_micro_usd = t.cost_micro_usd + excluded.cost_micro_usd,
              calls = t.calls + excluded.calls,
              unpriced = t.unpriced + excluded.unpriced
          )
          select max(id) as last from batch`),
      );
      after = batch!.last;
    }
  }
} finally {
  await client.end();
}
