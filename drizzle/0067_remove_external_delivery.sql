-- External delivery (hand-offs to Jira Cloud) was removed: every project
-- delivers in Lictory. Nobody used it on a live installation, so its data
-- is deleted outright, with the history and notifications it wrote.
DELETE FROM "sync_entity"
WHERE "type" = 'externalLink'
  OR ("type" = 'activity'
    AND "data"->>'action' IN ('exported', 'external_linked', 'external_unlinked'));
--> statement-breakpoint
DELETE FROM "activity"
WHERE "action" IN ('exported', 'external_linked', 'external_unlinked');
--> statement-breakpoint
DELETE FROM "notification" WHERE "kind" IN ('export_failed', 'export_completed');
--> statement-breakpoint
DELETE FROM "notification_preference" WHERE "kind" IN ('export_failed', 'export_completed');
--> statement-breakpoint
DELETE FROM "notification_event"
WHERE "notices" @> '[{"kind": "export_failed"}]'::jsonb
  OR "notices" @> '[{"kind": "export_completed"}]'::jsonb;
--> statement-breakpoint
UPDATE "sync_entity" SET "data" = "data" - 'deliveryMode', "updated_at" = now()
WHERE "type" = 'project' AND "data" ? 'deliveryMode';
--> statement-breakpoint
UPDATE "sync_entity" SET "data" = "data" - 'delivery', "updated_at" = now()
WHERE "type" = 'directory' AND "data" ? 'delivery';
--> statement-breakpoint
DROP TABLE "delivery_connection" CASCADE;--> statement-breakpoint
DROP TABLE "delivery_publication" CASCADE;--> statement-breakpoint
DROP TABLE "delivery_target" CASCADE;--> statement-breakpoint
DROP TABLE "work_item_external_link" CASCADE;--> statement-breakpoint
ALTER TABLE "discipline" DROP COLUMN "can_publish_delivery";--> statement-breakpoint
ALTER TABLE "project" DROP COLUMN "delivery_mode";--> statement-breakpoint
DROP TYPE "public"."delivery_connection_status";--> statement-breakpoint
DROP TYPE "public"."delivery_mode";--> statement-breakpoint
DROP TYPE "public"."delivery_provider_kind";--> statement-breakpoint
DROP TYPE "public"."delivery_publication_status";--> statement-breakpoint
DROP TYPE "public"."delivery_sync_status";
