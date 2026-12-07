DROP TABLE "organization_ai_policy" CASCADE;--> statement-breakpoint
ALTER TABLE "project" ALTER COLUMN "ai_action_policy" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "project" ALTER COLUMN "ai_action_policy" SET DEFAULT 'advisory'::text;--> statement-breakpoint
UPDATE "project" SET "ai_action_policy" = 'on_request' WHERE "ai_action_policy" = 'off';--> statement-breakpoint
DROP TYPE "public"."ai_action_policy";--> statement-breakpoint
CREATE TYPE "public"."ai_action_policy" AS ENUM('on_request', 'advisory', 'required');--> statement-breakpoint
ALTER TABLE "project" ALTER COLUMN "ai_action_policy" SET DEFAULT 'advisory'::"public"."ai_action_policy";--> statement-breakpoint
ALTER TABLE "project" ALTER COLUMN "ai_action_policy" SET DATA TYPE "public"."ai_action_policy" USING "ai_action_policy"::"public"."ai_action_policy";