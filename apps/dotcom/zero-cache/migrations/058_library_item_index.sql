-- Where an item comes among its library's items: a fractional index, as @tldraw/utils makes them
-- and as the SDK's board libraries store them. COLLATE "C" so Postgres orders and compares them
-- byte by byte, as clients do; max("index") finds where the next item goes.
ALTER TABLE public.library_item ADD COLUMN "index" VARCHAR COLLATE "C";

-- The nth fractional index key, counting 'a1' as the first: base-62 integer keys, whose head
-- letter says how many digits follow ('a' one, 'b' two, 'c' three). Covers 242233 keys, well past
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

-- migrate.ts runs through a pooler, so a temp function would outlive this run on that connection.
DROP FUNCTION pg_temp.nth_index_key(BIGINT);

ALTER TABLE public.library_item ALTER COLUMN "index" SET NOT NULL;

-- For workers and mutators deployed before this column, until they are replaced: they insert items
-- without an index, and move items between libraries keeping the one they had. Such an item goes
-- after the last of its library's items. Appending a digit makes a key above that one and below
-- every key above it, without working out the next whole key. The library's row is locked first,
-- as the current routes lock it, so items added concurrently can't take the same key.
CREATE FUNCTION public.library_item_index_after_last() RETURNS TRIGGER AS $$
BEGIN
	IF TG_OP = 'INSERT' AND NEW."index" IS NOT NULL THEN
		RETURN NEW;
	END IF;
	IF TG_OP = 'UPDATE' AND (
		NEW."libraryId" = OLD."libraryId" OR NEW."index" IS DISTINCT FROM OLD."index"
	) THEN
		RETURN NEW;
	END IF;
	PERFORM 1 FROM public.library WHERE "id" = NEW."libraryId" FOR NO KEY UPDATE;
	SELECT coalesce(max("index") || 'V', 'a1') INTO NEW."index"
	FROM public.library_item
	WHERE "libraryId" = NEW."libraryId" AND "id" <> NEW."id";
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER library_item_index_after_last
BEFORE INSERT OR UPDATE OF "libraryId" ON public.library_item
FOR EACH ROW EXECUTE FUNCTION public.library_item_index_after_last();

-- No two items in a library share an index. Serves lookups by "libraryId" alone too, which
-- library_item_library_id_idx (055) was for.
CREATE UNIQUE INDEX library_item_library_id_index_idx ON public.library_item("libraryId", "index");
DROP INDEX public.library_item_library_id_idx;
