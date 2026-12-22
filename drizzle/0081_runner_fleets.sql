ALTER TABLE "agent_session" ADD COLUMN "waiting_for" jsonb;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "read_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "runner" ADD COLUMN "fleet" jsonb;