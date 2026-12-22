-- Each of these indexes repeats the leading columns of a unique constraint on
-- the same table, in the same order and without a predicate, so the
-- constraint's index answers every lookup and foreign key check they served:
--   review_revision_idx (organization_id, work_item_id, revision_id)
--     ⊂ review_context_unique (organization_id, work_item_id, revision_id, id)
--   page_pull_request_page_idx (organization_id, page_id)
--     ⊂ page_pull_request_page_id_unique (organization_id, page_id, id)
--   page_thread_page_idx (organization_id, page_id)
--     ⊂ page_thread_page_id_unique (organization_id, page_id, id)
--   code_connection_org_idx (organization_id)
--     ⊂ code_connection_org_id_unique (organization_id, id)
-- Keeping both cost a second index insertion on every new row.
DROP INDEX "review_revision_idx";--> statement-breakpoint
DROP INDEX "page_pull_request_page_idx";--> statement-breakpoint
DROP INDEX "page_thread_page_idx";--> statement-breakpoint
DROP INDEX "code_connection_org_idx";
