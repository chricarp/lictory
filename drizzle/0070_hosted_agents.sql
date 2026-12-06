ALTER TYPE "public"."agent_kind" ADD VALUE 'hosted';--> statement-breakpoint
ALTER TABLE "runner" ALTER COLUMN "credential_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "runner" ALTER COLUMN "created_by_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "runner" ADD COLUMN "hosted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "runner_hosted_idx" ON "runner" USING btree ("organization_id") WHERE "runner"."hosted";--> statement-breakpoint
ALTER TABLE "runner" ADD CONSTRAINT "runner_hosted_shape" CHECK (("runner"."hosted" and "runner"."credential_hash" is null and "runner"."owner_id" is null) or (not "runner"."hosted" and "runner"."credential_hash" is not null and "runner"."created_by_id" is not null));