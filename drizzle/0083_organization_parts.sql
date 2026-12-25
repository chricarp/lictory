CREATE TABLE "organization_parts" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"work" boolean NOT NULL,
	"factory" boolean NOT NULL,
	"updated_by" text,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "organization_parts_one_on" CHECK ("organization_parts"."work" or "organization_parts"."factory")
);
--> statement-breakpoint
ALTER TABLE "factory_entity" ADD COLUMN "work_item_id" text;--> statement-breakpoint
ALTER TABLE "organization_parts" ADD CONSTRAINT "organization_parts_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "factory_entity_work_item_idx" ON "factory_entity" USING btree ("work_item_id") WHERE "factory_entity"."work_item_id" is not null;