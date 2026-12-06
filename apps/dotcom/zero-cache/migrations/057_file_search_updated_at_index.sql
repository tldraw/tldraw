-- Serves `search_boards` with `sort: 'updatedAt'` (searchBoards.ts) the way
-- `052_file_search_index.sql` serves its default order: each arm of the per-workspace merge filters
-- on `"owningGroupId" = :group` and orders by "updatedAt" desc, so a page is read in index order and
-- stops instead of top-N sorting the workspace.
--
-- The cost is on writes. "updatedAt" changes on every update to a row (the trigger in
-- `005_update_file_trigger.sql`), and until now no index covered it, so an update that touched no
-- other indexed column could be a HOT update. With this index none can: every board rename, share
-- toggle or other row change now also writes an entry here.
--
-- The lock and deadlock notes in 052 apply unchanged: built plainly, so writes to "file" block for the
-- build (1-2 seconds at production's shape for the same-sized 052 index) and until the run commits.
-- Keep it the only index build in its run, and never alongside one on "group_file".
--
-- IF NOT EXISTS matches on name only; see 052 before building it by hand ahead of the deploy.
CREATE INDEX IF NOT EXISTS "file_owning_group_updated_at_idx"
  ON public."file" ("owningGroupId", "updatedAt" DESC);
