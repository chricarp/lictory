-- work_item_project_idx (organization_id, project_id, updated_at) was read by
-- no query: lists come from the projections, and every query that filters a
-- project's items uses the (organization_id, project_id, …) prefix that
-- work_item_project_rank_idx and the two unique constraints already provide.
-- Its updated_at column changes on every write to an item, which made every
-- property change (priority, status, title…) a non-HOT update that inserted
-- into all twelve indexes of work_item. Without it, such an update can stay
-- on its page and touch no index.
DROP INDEX "work_item_project_idx";
