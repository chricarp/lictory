ALTER TABLE "member_work" ADD COLUMN "removed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "member_work" ADD COLUMN "saved_at" timestamp with time zone DEFAULT now() NOT NULL;