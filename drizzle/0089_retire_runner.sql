-- The retired host program and external fleet had no deployed users.
ALTER TABLE "runner" DROP CONSTRAINT "runner_protocol";--> statement-breakpoint
ALTER TABLE "runner_registration" DROP CONSTRAINT "runner_registration_protocol";--> statement-breakpoint
ALTER TABLE "runner" ALTER COLUMN "protocol" SET DEFAULT 2;--> statement-breakpoint
ALTER TABLE "runner" ALTER COLUMN "protocol" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "agent" DROP COLUMN "fleet_agent_id";--> statement-breakpoint
ALTER TABLE "agent_session" DROP COLUMN "returns";--> statement-breakpoint
ALTER TABLE "agent_session" DROP COLUMN "job_url";--> statement-breakpoint
ALTER TABLE "runner" DROP COLUMN "fleet";--> statement-breakpoint
ALTER TABLE "runner_registration" DROP COLUMN "protocol";--> statement-breakpoint
UPDATE "runner" SET "protocol" = NULL WHERE "hosted";--> statement-breakpoint
ALTER TABLE "runner" ADD CONSTRAINT "runner_protocol" CHECK (case when "runner"."hosted" then "runner"."protocol" is null else "runner"."protocol" is not distinct from 2 and "runner"."report" is not null end);