-- Sessions projected before `factory_entity.work_item_id` existed.
UPDATE "factory_entity" AS "e"
SET "work_item_id" = "a"."work_item_id"
FROM "agent_session" AS "a"
WHERE "e"."type" = 'session'
  AND "e"."key" = 'session:' || "a"."id"
  AND "e"."organization_id" = "a"."organization_id"
  AND "a"."work_item_id" IS NOT NULL;
