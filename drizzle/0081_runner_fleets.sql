ALTER TABLE "agent" ADD COLUMN "fleet_agent_id" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "waiting_for" jsonb;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "returns" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "read_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "runner" ADD COLUMN "fleet" jsonb;