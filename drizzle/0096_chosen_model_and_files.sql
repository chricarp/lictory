DROP INDEX "session_file_digest_idx";--> statement-breakpoint
ALTER TABLE "session_file" ALTER COLUMN "session_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "chosen_model" jsonb;--> statement-breakpoint
ALTER TABLE "session_file" ADD COLUMN "uploaded_by_id" text;--> statement-breakpoint
ALTER TABLE "session_file" ADD CONSTRAINT "session_file_uploaded_by_id_user_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "session_file_unsent_idx" ON "session_file" USING btree ("organization_id","uploaded_by_id","created_at") WHERE "session_file"."session_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "session_file_digest_idx" ON "session_file" USING btree ("session_id","name","digest") WHERE "session_file"."uploaded_by_id" is null;--> statement-breakpoint
ALTER TABLE "session_file" ADD CONSTRAINT "session_file_owner" CHECK ("session_file"."session_id" is not null or "session_file"."uploaded_by_id" is not null);