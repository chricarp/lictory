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
ALTER TABLE "usage_total" ADD CONSTRAINT "usage_total_dimensions" UNIQUE NULLS NOT DISTINCT("organization_id","day","purpose","project_id","agent_id","requested_by_id","model");--> statement-breakpoint
ALTER TABLE "model_connection" ADD CONSTRAINT "model_connection_work_shared" CHECK ("model_connection"."work_model" is null or ("model_connection"."enabled" and "model_connection"."owner_id" is null and "model_connection"."removed_at" is null and "model_connection"."secret" is not null and "model_connection"."provider" not in ('plan', 'tool-token')));--> statement-breakpoint
ALTER TABLE "usage_record" ADD CONSTRAINT "usage_record_source" CHECK ("usage_record"."source" in ('gateway', 'harness', 'lictory'));