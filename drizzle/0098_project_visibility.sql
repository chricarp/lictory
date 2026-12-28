CREATE TYPE "public"."project_visibility" AS ENUM('members', 'organization');--> statement-breakpoint
CREATE TABLE "entity_scope" (
	"key" text NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "entity_scope_key_project_id_pk" PRIMARY KEY("key","project_id")
);
--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "visibility" "project_visibility" DEFAULT 'organization' NOT NULL;--> statement-breakpoint
ALTER TABLE "capability_invocation" ADD COLUMN "project_id" text;--> statement-breakpoint
ALTER TABLE "audit_event" ADD COLUMN "project_id" text;--> statement-breakpoint
ALTER TABLE "configuration_audit" ADD COLUMN "project_id" text;--> statement-breakpoint
ALTER TABLE "sync_entity" ADD COLUMN "other_project_id" text;--> statement-breakpoint
ALTER TABLE "factory_entity" ADD COLUMN "project_id" text;--> statement-breakpoint
ALTER TABLE "factory_entity" ADD COLUMN "scope_key" text;--> statement-breakpoint
ALTER TABLE "channel_promotion" ADD COLUMN "project_id" text;--> statement-breakpoint
ALTER TABLE "code_entity" ADD COLUMN "scope_key" text;--> statement-breakpoint
ALTER TABLE "code_repository" ADD COLUMN "last_project_id" text;--> statement-breakpoint
ALTER TABLE "code_work_link" ADD COLUMN "agent_id" text;--> statement-breakpoint
ALTER TABLE "entity_scope" ADD CONSTRAINT "entity_scope_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "entity_scope_project_idx" ON "entity_scope" USING btree ("organization_id","project_id");
--> statement-breakpoint
-- Every existing project stays open to its organization (the column's
-- default), so a row written before this release, or by the previous one
-- until it is replaced, reaches who it always reached. What follows names the
-- project on rows that did not carry it; making a project members-only
-- completes them again (packages/core/src/domain/project-access.ts).
--
-- A session's own row carries its id as `session_id`, so its members and its
-- log are read through it. A trigger, so the previous release's writes carry
-- it too.
CREATE FUNCTION "factory_entity_session_id"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	NEW."session_id" := NEW."data"->>'id';
	RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "factory_entity_session_id" BEFORE INSERT OR UPDATE ON "factory_entity" FOR EACH ROW WHEN (NEW."type" = 'session') EXECUTE FUNCTION "factory_entity_session_id"();--> statement-breakpoint
UPDATE "factory_entity" SET "project_id" = "data"->>'projectId' WHERE "type" IN ('session', 'responsibility');--> statement-breakpoint
UPDATE "channel_promotion" p SET "project_id" = w."project_id" FROM "work_item" w WHERE w."organization_id" = p."organization_id" AND w."id" = p."work_item_id";--> statement-breakpoint
UPDATE "space_entity" e SET "project_id" = w."project_id" FROM "work_item" w WHERE w."organization_id" = e."organization_id" AND w."id" = e."work_item_id" AND e."project_id" IS NULL;--> statement-breakpoint
UPDATE "space_entity" e SET "project_id" = w."project_id" FROM "work_item" w WHERE e."type" = 'pageActivity' AND w."organization_id" = e."organization_id" AND w."id" IN (e."data"->'detail'->>'workItemId', e."data"->'detail'->'origin'->>'workItemId');--> statement-breakpoint
UPDATE "space_entity" SET "project_id" = "data"->'detail'->>'projectId' WHERE "type" = 'pageActivity' AND "data"->'detail'->>'projectId' IS NOT NULL;--> statement-breakpoint
UPDATE "sync_entity" e SET "other_project_id" = w."project_id", "data" = e."data" || jsonb_build_object('toProjectId', w."project_id") FROM "work_item" w WHERE e."type" = 'relation' AND w."organization_id" = e."organization_id" AND w."id" = e."data"->>'toId' AND w."project_id" <> e."project_id";--> statement-breakpoint
WITH named AS (
	UPDATE "activity" a SET "detail" = a."detail" || jsonb_build_object('otherProjectId', o."project_id")
	FROM "work_item" o
	WHERE a."action" IN ('relation_added', 'relation_removed') AND o."organization_id" = a."organization_id" AND o."id" IN (a."detail"->>'toId', a."detail"->>'fromId') AND o."id" <> a."work_item_id" AND o."project_id" <> a."project_id"
	RETURNING a."id", o."project_id"
)
UPDATE "sync_entity" e SET "other_project_id" = n."project_id", "data" = jsonb_set(e."data", '{detail,otherProjectId}', to_jsonb(n."project_id")) FROM named n WHERE e."key" = 'activity:' || n."id";
