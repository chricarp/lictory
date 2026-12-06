CREATE TABLE "agent_memory_note" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"content" text NOT NULL,
	"session_id" text,
	"created_by_id" text NOT NULL,
	"created_by_agent" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	"retired_by_id" text,
	"retired_by_session_id" text,
	CONSTRAINT "agent_memory_note_content" CHECK (length(trim("agent_memory_note"."content")) > 0 and length("agent_memory_note"."content") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "agent_steering_version" (
	"organization_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"version" integer NOT NULL,
	"text" text NOT NULL,
	"author_id" text NOT NULL,
	"restored_from" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_steering_version_agent_id_version_pk" PRIMARY KEY("agent_id","version"),
	CONSTRAINT "agent_steering_version_positive" CHECK ("agent_steering_version"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "role" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "home_project_id" text;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "home_team_id" text;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "steering_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "steering_version" integer;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "briefing" jsonb;--> statement-breakpoint
ALTER TABLE "agent_memory_note" ADD CONSTRAINT "agent_memory_note_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memory_note" ADD CONSTRAINT "agent_memory_note_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memory_note" ADD CONSTRAINT "agent_memory_note_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memory_note" ADD CONSTRAINT "agent_memory_note_retired_by_id_user_id_fk" FOREIGN KEY ("retired_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_steering_version" ADD CONSTRAINT "agent_steering_version_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_steering_version" ADD CONSTRAINT "agent_steering_version_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_steering_version" ADD CONSTRAINT "agent_steering_version_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_memory_note_agent_idx" ON "agent_memory_note" USING btree ("organization_id","agent_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_steering_version_organization_idx" ON "agent_steering_version" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_home_project_id_project_id_fk" FOREIGN KEY ("home_project_id") REFERENCES "public"."project"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_home_team_id_team_id_fk" FOREIGN KEY ("home_team_id") REFERENCES "public"."team"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_role_length" CHECK (length("agent"."role") <= 60);--> statement-breakpoint
ALTER TABLE "agent" ADD CONSTRAINT "agent_home_team_project" CHECK ("agent"."home_team_id" is null or "agent"."home_project_id" is not null);--> statement-breakpoint
-- An agent's existing instructions become version 1 of its steering.
INSERT INTO "agent_steering_version" ("organization_id", "agent_id", "version", "text", "author_id", "created_at")
SELECT "organization_id", "id", 1, "instructions", "owner_id", "updated_at" FROM "agent"
WHERE "instructions" <> '' AND "steering_version" = 0
ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "agent" SET "steering_version" = 1 WHERE "instructions" <> '' AND "steering_version" = 0;
