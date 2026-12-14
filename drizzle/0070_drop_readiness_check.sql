-- readiness_check and its check_status enum came with the first schema and
-- no release ever wrote a row: readiness is computed from evidence
-- (contracts/readiness.ts) and person sign-offs live in readiness_sign_off.
-- Neither is in the Zero publication. Released versions only touch the
-- table in the organization export (an always-empty entity file) and
-- organization deletion; both are worker jobs that retry, so a previous
-- release running against this schema during an upgrade recovers once the
-- new release is active.
DROP TABLE "readiness_check" CASCADE;--> statement-breakpoint
DROP TYPE "public"."check_status";
