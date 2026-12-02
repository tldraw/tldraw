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
