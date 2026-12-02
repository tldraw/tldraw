-- Where a library comes among those added to its file, set when someone reorders them: a
-- fractional index, compared byte by byte (hence COLLATE "C"), as clients compare them. Null until
-- then, and for a library added since: those come after the ordered ones, oldest library first.
ALTER TABLE public.file_library ADD COLUMN "sortIndex" VARCHAR COLLATE "C";
