CREATE TABLE "session_member" (
	"organization_id" text NOT NULL,
	"session_id" text NOT NULL,
	"generation" integer NOT NULL,
	"member_id" text NOT NULL,
	"data" jsonb NOT NULL,
	CONSTRAINT "session_member_organization_id_session_id_generation_member_id_pk" PRIMARY KEY("organization_id","session_id","generation","member_id")
);
--> statement-breakpoint
CREATE TABLE "member_work" (
	"organization_id" text NOT NULL,
	"session_id" text NOT NULL,
	"generation" integer NOT NULL,
	"member_id" text NOT NULL,
	"path" text NOT NULL,
	"branch" text NOT NULL,
	"base" text NOT NULL,
	"head" text NOT NULL,
	"ref" text,
	"bundle" "bytea",
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"truncated" boolean DEFAULT false NOT NULL,
	"patch" text,
	CONSTRAINT "member_work_organization_id_session_id_generation_member_id_pk" PRIMARY KEY("organization_id","session_id","generation","member_id")
);
--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "way" text DEFAULT 'solo' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent" ADD COLUMN "crew" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "way" text DEFAULT 'solo' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "crew" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "agent_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session" ADD COLUMN "working_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_session_event" ADD COLUMN "member_id" text;--> statement-breakpoint
ALTER TABLE "factory_entity" ADD COLUMN "session_id" text;--> statement-breakpoint
ALTER TABLE "gateway_key" ADD COLUMN "agent_id" text;--> statement-breakpoint
ALTER TABLE "gateway_key" ADD COLUMN "participant_id" text;--> statement-breakpoint
ALTER TABLE "session_attempt" ADD COLUMN "crew_trouble" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "session_attempt" ADD COLUMN "crew_connections" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "session_member" ADD CONSTRAINT "session_member_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_member" ADD CONSTRAINT "session_member_session_id_agent_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_work" ADD CONSTRAINT "member_work_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_work" ADD CONSTRAINT "member_work_session_id_agent_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "session_member_events_idx" ON "agent_session_event" USING btree ("session_id","member_id","sequence") WHERE "agent_session_event"."member_id" is not null;--> statement-breakpoint
CREATE INDEX "factory_entity_session_idx" ON "factory_entity" USING btree ("session_id") WHERE "factory_entity"."session_id" is not null;
--> statement-breakpoint
ALTER TABLE "usage_record" ADD COLUMN "participant_id" text;--> statement-breakpoint
ALTER TABLE "model_call" ADD COLUMN "participant_id" text;
