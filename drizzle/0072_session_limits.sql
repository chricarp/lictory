ALTER TABLE "agent" ADD COLUMN "max_work_minutes" integer DEFAULT 120 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "max_concurrent_sessions" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "worked_seconds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "working_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_session_limits" CHECK ("agent"."max_work_minutes" between 5 and 1440 and "agent"."max_concurrent_sessions" between 1 and 20);--> statement-breakpoint
-- Sessions working when this runs start their clock now: none of them fails at once.
UPDATE "agent_session" SET "working_since" = now() WHERE "status" IN ('assigned', 'running') AND "working_since" IS NULL;
