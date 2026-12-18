-- Neither index has a reader: no query filters work items by creator or
-- assignee (lists and "assigned to me" read the projections), and they back
-- no foreign key check, because users are never deleted (account deletion
-- anonymizes the row and keeps it). Each one cost an index insertion on
-- every new item and every update that is not HOT.
DROP INDEX "work_item_creator_idx";--> statement-breakpoint
DROP INDEX "work_item_assignee_idx";
