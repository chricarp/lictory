CREATE TABLE "project_environment" (
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"repository_id" text NOT NULL,
	"setup_command" text,
	"allowed_hosts" jsonb,
	"environment" jsonb NOT NULL,
	"updated_by_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_environment_organization_id_project_id_repository_id_pk" PRIMARY KEY("organization_id","project_id","repository_id")
);
--> statement-breakpoint
CREATE TABLE "project_secret" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"repository_id" text NOT NULL,
	"name" text NOT NULL,
	"scope" text NOT NULL,
	"value" "bytea" NOT NULL,
	"updated_by_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_secret_scope" CHECK ("project_secret"."scope" in ('setup', 'agent'))
);
--> statement-breakpoint
ALTER TABLE "organization_parts" ADD COLUMN "agents_stopped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "organization_parts" ADD COLUMN "agents_stopped_by" text;--> statement-breakpoint
ALTER TABLE "session_attempt" ADD COLUMN "connection_id" text;--> statement-breakpoint
ALTER TABLE "session_attempt" ADD COLUMN "secret_ids" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_environment" ADD CONSTRAINT "project_environment_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_environment" ADD CONSTRAINT "project_environment_updated_by_id_user_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_environment" ADD CONSTRAINT "project_environment_link_fk" FOREIGN KEY ("organization_id","repository_id","project_id") REFERENCES "public"."code_repository_project"("organization_id","repository_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_secret" ADD CONSTRAINT "project_secret_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_secret" ADD CONSTRAINT "project_secret_updated_by_id_user_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_secret" ADD CONSTRAINT "project_secret_link_fk" FOREIGN KEY ("organization_id","repository_id","project_id") REFERENCES "public"."code_repository_project"("organization_id","repository_id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_secret_name_idx" ON "project_secret" USING btree ("organization_id","project_id","repository_id","name");