CREATE TABLE "code_bundle" (
	"organization_id" text NOT NULL,
	"repository_id" text NOT NULL,
	"head" text NOT NULL,
	"base" text NOT NULL,
	"bundle" "bytea" NOT NULL,
	"files" jsonb NOT NULL,
	"passed" boolean NOT NULL,
	CONSTRAINT "code_bundle_organization_id_repository_id_head_pk" PRIMARY KEY("organization_id","repository_id","head")
);
--> statement-breakpoint
ALTER TABLE "code_repository" ALTER COLUMN "connection_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "code_write" ALTER COLUMN "connection_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "code_bundle" ADD CONSTRAINT "code_bundle_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_bundle" ADD CONSTRAINT "code_bundle_organization_id_repository_id_code_repository_organization_id_id_fk" FOREIGN KEY ("organization_id","repository_id") REFERENCES "public"."code_repository"("organization_id","id") ON DELETE cascade ON UPDATE no action;