ALTER TABLE "agent_session" ADD COLUMN "job_url" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "head_sha" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "completion_receipt" text;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "pending_publication" jsonb;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "publication_due_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "agent_session_publication_idx" ON "agent_session" USING btree ("publication_due_at") WHERE "agent_session"."publication_due_at" is not null;