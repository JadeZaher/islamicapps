-- 0032: cited birth year on narrator_bios (gap-fill). See src/scripts/db/context-gaps/AGENTS.md.
ALTER TABLE "narrator_bios" ADD COLUMN "birth_year_hijri" integer;