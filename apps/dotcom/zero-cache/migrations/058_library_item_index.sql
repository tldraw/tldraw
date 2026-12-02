-- Where an item comes among its library's items: a fractional index, as @tldraw/utils makes them
-- and as the SDK's board libraries store them. COLLATE "C" so Postgres orders and compares them
-- byte by byte, as clients do; max("index") finds where the next item goes.
ALTER TABLE public.library_item ADD COLUMN "index" VARCHAR COLLATE "C";

-- The nth fractional index key, counting 'a1' as the first: base-62 integer keys, whose head
-- letter says how many digits follow ('a' one, 'b' two, 'c' three). Covers 238389 keys, well past
-- MAX_NUMBER_OF_LIBRARY_ITEMS.
CREATE FUNCTION pg_temp.nth_index_key(n BIGINT) RETURNS VARCHAR AS $$
DECLARE
	digits CONSTANT TEXT := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
	m BIGINT;
BEGIN
	IF n < 62 THEN
		RETURN 'a' || substr(digits, n::INT + 1, 1);
	END IF;
	m := n - 62;
	IF m < 3844 THEN
		RETURN 'b' || substr(digits, (m / 62)::INT + 1, 1) || substr(digits, (m % 62)::INT + 1, 1);
	END IF;
	m := m - 3844;
	RETURN 'c' || substr(digits, (m / 3844)::INT + 1, 1)
		|| substr(digits, ((m / 62) % 62)::INT + 1, 1)
		|| substr(digits, (m % 62)::INT + 1, 1);
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Existing items keep the order they were listed in: oldest first.
UPDATE public.library_item AS item
SET "index" = pg_temp.nth_index_key(ordered.n)
FROM (
	SELECT "id", row_number() OVER (PARTITION BY "libraryId" ORDER BY "createdAt", "id") AS n
	FROM public.library_item
) AS ordered
WHERE item."id" = ordered."id";

-- The default is for workers deployed before this column, which add items without an index until
-- they are replaced: without it their inserts would fail. Such an item goes first in its library,
-- level with any other at 'a1'.
ALTER TABLE public.library_item
	ALTER COLUMN "index" SET DEFAULT 'a1',
	ALTER COLUMN "index" SET NOT NULL;

-- Serves lookups by "libraryId" alone too, which library_item_library_id_idx (055) was for.
CREATE INDEX library_item_library_id_index_idx ON public.library_item("libraryId", "index");
DROP INDEX public.library_item_library_id_idx;
