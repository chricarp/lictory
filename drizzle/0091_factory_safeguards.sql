ALTER TABLE "project" ADD COLUMN "allow_personal_machines" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organization_parts" ADD COLUMN "independent_approval" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "session_attempt" ADD COLUMN "reported_usage" jsonb;