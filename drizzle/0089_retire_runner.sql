-- Hosted workers used the same protocol marker as the retired host program.
-- Keep their sessions, and remove only the retired program’s machines and invitations.
ALTER TABLE "runner" DROP CONSTRAINT "runner_protocol";--> statement-breakpoint
ALTER TABLE "runner_registration" DROP CONSTRAINT "runner_registration_protocol";--> statement-breakpoint
ALTER TABLE "runner" ALTER COLUMN "protocol" SET DEFAULT 2;--> statement-breakpoint
ALTER TABLE "runner" ALTER COLUMN "protocol" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "agent" DROP COLUMN "fleet_agent_id";--> statement-breakpoint
ALTER TABLE "runner" DROP COLUMN "labels";--> statement-breakpoint
ALTER TABLE "agent_session" DROP COLUMN "discarded_files";--> statement-breakpoint
ALTER TABLE "agent_session" DROP COLUMN "returns";--> statement-breakpoint
ALTER TABLE "agent_session" DROP COLUMN "job_url";--> statement-breakpoint
ALTER TABLE "runner" DROP COLUMN "fleet";--> statement-breakpoint
DELETE FROM "runner_registration" WHERE "protocol" = 1;--> statement-breakpoint
ALTER TABLE "runner_registration" DROP COLUMN "protocol";--> statement-breakpoint
DELETE FROM "factory_entity" WHERE "type" = 'runner' AND "key" IN (
  SELECT 'runner:' || "id" FROM "runner" WHERE NOT "hosted" AND "protocol" = 1
);--> statement-breakpoint
DELETE FROM "runner" WHERE NOT "hosted" AND "protocol" = 1;--> statement-breakpoint
UPDATE "runner" SET "protocol" = NULL WHERE "hosted";--> statement-breakpoint
ALTER TABLE "runner" ADD CONSTRAINT "runner_protocol" CHECK (case when "runner"."hosted" then "runner"."protocol" is null else "runner"."protocol" is not distinct from 2 and "runner"."report" is not null end);