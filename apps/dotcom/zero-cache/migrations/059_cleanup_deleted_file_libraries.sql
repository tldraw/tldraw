-- Deleting a file marks it "isDeleted" rather than deleting its row, so file_library's cascade
-- from "file" never runs: the file's rows stayed, and each went on counting toward its library's
-- "fileCount". cleanup_deleted_file (023) now deletes them with the file's other associations;
-- count_library_files (055) uncounts each row as it goes.
CREATE OR REPLACE FUNCTION cleanup_deleted_file() RETURNS TRIGGER AS $$
BEGIN
  DELETE FROM "file_state"
  WHERE "fileId" = NEW."id";

  DELETE FROM "group_file"
  WHERE "fileId" = NEW."id";

  DELETE FROM "file_library"
  WHERE "fileId" = NEW."id";

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- The rows left by files deleted before this.
DELETE FROM public."file_library" AS fl
USING public."file" AS f
WHERE f."id" = fl."fileId" AND f."isDeleted" = true;

-- A workspace's libraries went only when its row was hard-deleted, or with deleteWorkspace's own
-- deletes. Account deletion soft-deletes groups and hard-deletes them later, so a run that stopped
-- in between left them, and their items' R2 objects, in place. Nothing restores a deleted group,
-- so cleanup_deleted_group (023) now deletes them; library_item_object's trigger queues the
-- objects.
CREATE OR REPLACE FUNCTION cleanup_deleted_group() RETURNS TRIGGER AS $$
BEGIN
  -- Delete all group_user associations for this group
  DELETE FROM "group_user"
  WHERE "groupId" = NEW."id";

  -- Delete all group_file associations for this group
  DELETE FROM "group_file"
  WHERE "groupId" = NEW."id";

  -- Mark all files owned by this group as deleted
  UPDATE "file"
  SET "isDeleted" = true
  WHERE "owningGroupId" = NEW."id";

  DELETE FROM "library"
  WHERE "owningGroupId" = NEW."id";

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- The libraries left in groups deleted before this.
DELETE FROM public."library" AS l
USING public."group" AS g
WHERE g."id" = l."owningGroupId" AND g."isDeleted" = true;
