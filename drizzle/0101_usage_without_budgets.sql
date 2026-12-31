-- Budgets are gone: Lictory shows what agents used and never holds work back
-- over it. Destructive on purpose (the owner's decision, before anybody used
-- them): the limits and the upper bounds kept for them have no other reader.
-- Until the new release is active, the previous one cannot start model calls.
ALTER TABLE "budget" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "budget" CASCADE;--> statement-breakpoint
ALTER TABLE "usage_total" DROP CONSTRAINT "usage_total_dimensions";--> statement-breakpoint
-- The days' sums get new dimensions. They are written again below, from the
-- records, which are never removed.
DELETE FROM "usage_total";--> statement-breakpoint
ALTER TABLE "usage_record" ADD COLUMN "tool" text;--> statement-breakpoint
ALTER TABLE "usage_record" ADD COLUMN "team_id" text;--> statement-breakpoint
ALTER TABLE "usage_record" ADD COLUMN "cache_read_micro_usd" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_record" ADD COLUMN "cache_write_micro_usd" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_record" ADD COLUMN "output_micro_usd" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_record" ADD COLUMN "cache_saved_micro_usd" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_total" ADD COLUMN "source" text NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_total" ADD COLUMN "tool" text;--> statement-breakpoint
ALTER TABLE "usage_total" ADD COLUMN "team_id" text;--> statement-breakpoint
ALTER TABLE "usage_total" ADD COLUMN "cache_read_micro_usd" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_total" ADD COLUMN "cache_write_micro_usd" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_total" ADD COLUMN "output_micro_usd" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_total" ADD COLUMN "cache_saved_micro_usd" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "model_call" DROP COLUMN "tokens";--> statement-breakpoint
ALTER TABLE "model_call" DROP COLUMN "micro_usd";--> statement-breakpoint
ALTER TABLE "usage_record" DROP COLUMN "unpriced_micro_usd";--> statement-breakpoint
ALTER TABLE "usage_total" DROP COLUMN "unpriced_micro_usd";--> statement-breakpoint
ALTER TABLE "usage_total" ADD CONSTRAINT "usage_total_dimensions" UNIQUE NULLS NOT DISTINCT("organization_id","day","purpose","project_id","agent_id","requested_by_id","model","source","tool","team_id");--> statement-breakpoint
UPDATE "usage_record" r SET
  "tool" = (SELECT CASE a."harness" WHEN 'claude-code' THEN 'claude' ELSE a."harness" END
    FROM "agent" a WHERE a."id" = r."agent_id" AND a."organization_id" = r."organization_id"
      AND a."harness" IN ('claude-code', 'codex', 'copilot', 'opencode', 'pi')
      AND r."purpose" = 'machine'),
  "team_id" = (SELECT i."team_id" FROM "agent_session" q
    JOIN "work_item" i ON i."id" = q."work_item_id" AND i."organization_id" = q."organization_id"
    WHERE q."id" = r."session_id" AND q."organization_id" = r."organization_id");--> statement-breakpoint
INSERT INTO "usage_total" ("organization_id", "day", "purpose", "project_id", "agent_id",
  "requested_by_id", "model", "source", "tool", "team_id", "input_tokens",
  "cached_input_tokens", "cache_write_tokens", "output_tokens", "cost_micro_usd",
  "calls", "unpriced", "estimated")
SELECT "organization_id", ("created_at" AT TIME ZONE 'utc')::date, "purpose", "project_id",
  "agent_id", "requested_by_id", "model", "source", "tool", "team_id",
  sum("input_tokens"), sum("cached_input_tokens"), sum("cache_write_tokens"),
  sum("output_tokens"), coalesce(sum("cost_micro_usd"), 0), count(*),
  count(*) FILTER (WHERE "cost_micro_usd" IS NULL), count(*) FILTER (WHERE "estimated")
FROM "usage_record" GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10;--> statement-breakpoint
-- Work that waited for a budget goes on.
UPDATE "agent_session" SET "waiting_for" = NULL, "not_before" = NULL
WHERE "waiting_for"->>'on' = 'budget';
