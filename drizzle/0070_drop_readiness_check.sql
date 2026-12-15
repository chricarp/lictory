-- readiness_check and its check_status enum came with the first schema and
-- no release ever wrote a row: readiness is computed from evidence
-- (contracts/readiness.ts) and person sign-offs live in readiness_sign_off.
-- Neither is in the Zero publication, and API, Zero and clients never read
-- the table. Dropped in one release, a deliberate exception to
-- expand/contract: the previous release's worker still selects the table in
-- the organization export (an always-empty entity file) and deletes from it
-- in organization deletion. Until the new worker is active (or after a
-- rollback to an older release), an export fails each attempt and ends
-- failed after three, so the person starts a new one; a due deletion retries
-- every 15 minutes and completes under the new release.
DROP TABLE "readiness_check" CASCADE;--> statement-breakpoint
DROP TYPE "public"."check_status";
