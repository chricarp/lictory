ALTER TABLE "agent_session" DROP CONSTRAINT "agent_session_next_reason";--> statement-breakpoint
ALTER TABLE "organization_parts" ADD COLUMN "task_limits" jsonb;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "may_start_tasks" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "started_by_session_id" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "root_session_id" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "integrated_items" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "task_depth" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "task_limits" jsonb;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "task_wakes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "task_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "open_task_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "task_wait" jsonb;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "task_pull_request" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "refs_expired_through" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "refs_removed_through" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "session_attempt" ADD COLUMN "allocated_seconds" integer;--> statement-breakpoint
CREATE INDEX "agent_session_tasks_idx" ON "agent_session" USING btree ("organization_id","started_by_session_id") WHERE "agent_session"."started_by_session_id" is not null;--> statement-breakpoint
CREATE INDEX "agent_session_root_idx" ON "agent_session" USING btree ("organization_id","root_session_id") WHERE "agent_session"."root_session_id" is not null;--> statement-breakpoint
CREATE INDEX "agent_session_task_wait_idx" ON "agent_session" USING btree ("parked_at") WHERE "agent_session"."task_wait" is not null;--> statement-breakpoint
ALTER TABLE "agent_session" ADD CONSTRAINT "agent_session_next_reason" CHECK ("agent_session"."next_reason" in ('start', 'retry', 'recovery', 'follow_up', 'answer', 'tasks', 'publish'));