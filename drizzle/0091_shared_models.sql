ALTER TABLE "usage_total" DROP CONSTRAINT "usage_total_dimensions";--> statement-breakpoint
ALTER TABLE "usage_record" DROP CONSTRAINT "usage_record_source";--> statement-breakpoint
ALTER TABLE "agent" DROP CONSTRAINT "agent_model_connection_id_model_connection_id_fk";
--> statement-breakpoint
ALTER TABLE "gateway_key" DROP CONSTRAINT "gateway_key_connection_id_model_connection_id_fk";
--> statement-breakpoint
ALTER TABLE "model_call" ALTER COLUMN "agent_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "model_call" ALTER COLUMN "session_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "model_call" ALTER COLUMN "attempt_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_record" ALTER COLUMN "agent_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_record" ALTER COLUMN "session_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_total" ALTER COLUMN "agent_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_ai_setting" ADD COLUMN "machines" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "model_call" ADD COLUMN "purpose" text DEFAULT 'machine' NOT NULL;--> statement-breakpoint
ALTER TABLE "model_connection" ADD COLUMN "work_model" text;--> statement-breakpoint
ALTER TABLE "usage_record" ADD COLUMN "purpose" text DEFAULT 'machine' NOT NULL;--> statement-breakpoint
ALTER TABLE "usage_total" ADD COLUMN "purpose" text DEFAULT 'machine' NOT NULL;--> statement-breakpoint
ALTER TABLE "session_attempt" ADD COLUMN "reported_usage" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "model_connection_work_idx" ON "model_connection" USING btree ("organization_id") WHERE "model_connection"."work_model" is not null;--> statement-breakpoint
-- A machine attempt already counted by the gateway or its plan must not
-- be added again. Earlier reports have a session date, not a call date.
-- Preserve them as reports, separately from measured calls.
WITH reports AS (
  INSERT INTO usage_record (id, organization_id, purpose, project_id, agent_id, session_id,
    requested_by_id, model, source, input_tokens, output_tokens, cost_micro_usd, created_at)
  SELECT 'legacy:' || a.id || ':' || r.key, a.organization_id, 'legacy', a.project_id,
    a.agent_id, a.id, a.requested_by_id, r.value->>'model', 'harness',
    (r.value->>'inputTokens')::bigint, (r.value->>'outputTokens')::bigint,
    round((r.value->>'costUsd')::numeric * 1000000), a.created_at
  FROM agent_session a CROSS JOIN LATERAL jsonb_each(a.usage) r
  WHERE NOT EXISTS (SELECT 1 FROM session_attempt t
    WHERE t.organization_id = a.organization_id AND t.session_id = a.id AND t.id = r.key AND t.ended_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM usage_record u
    WHERE u.organization_id = a.organization_id AND u.session_id = a.id AND u.attempt_id = r.key)
  RETURNING *
)
INSERT INTO usage_total (organization_id, day, purpose, project_id, agent_id, requested_by_id,
  model, input_tokens, output_tokens, cost_micro_usd, calls, unpriced)
SELECT organization_id, (created_at AT TIME ZONE 'utc')::date, purpose, project_id, agent_id,
  requested_by_id, model, sum(input_tokens), sum(output_tokens), coalesce(sum(cost_micro_usd),0),
  count(*), count(*) FILTER (WHERE cost_micro_usd IS NULL)
FROM reports GROUP BY 1,2,3,4,5,6,7;
--> statement-breakpoint
UPDATE session_attempt t SET reported_usage = jsonb_build_object(
 'inputTokens',a.usage->t.id->'inputTokens','cachedInputTokens',0,'outputTokens',a.usage->t.id->'outputTokens')
FROM agent_session a WHERE a.organization_id=t.organization_id AND a.id=t.session_id
 AND a.usage ? t.id AND t.ended_at IS NULL;
--> statement-breakpoint
ALTER TABLE "agent_session" DROP COLUMN "usage";--> statement-breakpoint
ALTER TABLE "usage_total" ADD CONSTRAINT "usage_total_dimensions" UNIQUE NULLS NOT DISTINCT("organization_id","day","purpose","project_id","agent_id","requested_by_id","model");--> statement-breakpoint
ALTER TABLE "model_connection" ADD CONSTRAINT "model_connection_work_shared" CHECK ("model_connection"."work_model" is null or ("model_connection"."enabled" and "model_connection"."owner_id" is null and "model_connection"."removed_at" is null and "model_connection"."secret" is not null and "model_connection"."provider" not in ('plan', 'tool-token')));--> statement-breakpoint
ALTER TABLE "usage_record" ADD CONSTRAINT "usage_record_source" CHECK ("usage_record"."source" in ('gateway', 'harness', 'lictory'));