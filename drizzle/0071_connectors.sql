ALTER TYPE "public"."agent_kind" ADD VALUE IF NOT EXISTS 'hosted';--> statement-breakpoint
CREATE TABLE "agent_connector" (
	"agent_id" text NOT NULL,
	"connector_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"assigned_by_id" text NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_connector_agent_id_connector_id_pk" PRIMARY KEY("agent_id","connector_id")
);
--> statement-breakpoint
CREATE TABLE "connector" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"url" text NOT NULL,
	"auth_kind" text DEFAULT 'none' NOT NULL,
	"auth_header" text,
	"secret" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"agent_ids" text[],
	"project_ids" text[],
	"server_name" text,
	"server_version" text,
	"protocol_version" text,
	"last_checked_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"refresh_lease_until" timestamp with time zone,
	"created_by_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_key_format" CHECK ("connector"."key" ~ '^[a-z][a-z0-9_]{1,23}$'),
	CONSTRAINT "connector_name_present" CHECK (length(trim("connector"."name")) > 0),
	CONSTRAINT "connector_auth_kind" CHECK ("connector"."auth_kind" in ('none', 'bearer', 'header'))
);
--> statement-breakpoint
CREATE TABLE "connector_call" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"connector_id" text,
	"connector_name" text NOT NULL,
	"tool" text NOT NULL,
	"agent_id" text NOT NULL,
	"session_id" text,
	"user_id" text NOT NULL,
	"outcome" text NOT NULL,
	"error" text,
	"duration_ms" integer NOT NULL,
	"result_bytes" integer,
	"truncated" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "connector_call_outcome" CHECK ("connector_call"."outcome" in ('ok', 'error', 'failed', 'refused'))
);
--> statement-breakpoint
CREATE TABLE "connector_tool" (
	"connector_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"title" text,
	"description" text DEFAULT '' NOT NULL,
	"input_schema" jsonb NOT NULL,
	"annotations" jsonb,
	"definition_hash" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"asks_first" boolean DEFAULT false NOT NULL,
	"disabled_reason" text,
	"removed_at" timestamp with time zone,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_tool_connector_id_name_pk" PRIMARY KEY("connector_id","name"),
	CONSTRAINT "connector_tool_disabled_reason" CHECK ("connector_tool"."disabled_reason" is null or "connector_tool"."disabled_reason" in ('removed', 'changed'))
);
--> statement-breakpoint
ALTER TABLE "agent_connector" ADD CONSTRAINT "agent_connector_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_connector" ADD CONSTRAINT "agent_connector_connector_id_connector_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connector"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_connector" ADD CONSTRAINT "agent_connector_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_connector" ADD CONSTRAINT "agent_connector_assigned_by_id_user_id_fk" FOREIGN KEY ("assigned_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector" ADD CONSTRAINT "connector_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector" ADD CONSTRAINT "connector_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_call" ADD CONSTRAINT "connector_call_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_call" ADD CONSTRAINT "connector_call_connector_id_connector_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connector"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_call" ADD CONSTRAINT "connector_call_agent_id_agent_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agent"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_call" ADD CONSTRAINT "connector_call_session_id_agent_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."agent_session"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_tool" ADD CONSTRAINT "connector_tool_connector_id_connector_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connector"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_tool" ADD CONSTRAINT "connector_tool_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_connector_connector_idx" ON "agent_connector" USING btree ("connector_id");--> statement-breakpoint
CREATE INDEX "agent_connector_organization_idx" ON "agent_connector" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "connector_key_idx" ON "connector" USING btree ("organization_id","key");--> statement-breakpoint
CREATE INDEX "connector_refresh_idx" ON "connector" USING btree ("last_checked_at");--> statement-breakpoint
CREATE INDEX "connector_call_organization_idx" ON "connector_call" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "connector_call_agent_idx" ON "connector_call" USING btree ("agent_id","created_at");--> statement-breakpoint
CREATE INDEX "connector_tool_organization_idx" ON "connector_tool" USING btree ("organization_id");