-- Heavy index builds (section 2.6, 7.1). NOT a migration: CREATE INDEX CONCURRENTLY cannot run inside the
-- drizzle migrator's single transaction. Run by an operator in a load window, after the first bundle load,
-- as the schema owner, outside any transaction block (psql -f, autocommit on). Record the built size in
-- data-architecture.md section 2.8. src/db/verify.ts accepts these indexes as optional.
-- Session-only; 128MB is a chosen value sized for the 250-450 MB memory budget (section 1.4), not a doc figure.
SET maintenance_work_mem = '128MB';

-- Arabic text search: trigram GIN over the project-normalized Arabic (section 7.2).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "hadiths_text_ar_normalized_trgm_idx"
  ON "hadiths" USING gin ("text_ar_normalized" gin_trgm_ops);

-- 0029 covering indexes (index-only narrator appearances and search gate), built here CONCURRENTLY before the migration so its
-- CREATE INDEX IF NOT EXISTS is a no-op on production. Built 2026-11-29: 22 MB, 46 MB, 19 MB, 6 MB.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "chain_mentions_narrator_page_idx" ON "chain_mentions" ("narrator_id")
  INCLUDE ("id", "hadith_id", "chain_id", "position") WHERE "retired_at" IS NULL AND "narrator_id" IS NOT NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS "chain_mention_candidates_narrator_page_idx" ON "chain_mention_candidates" ("narrator_id")
  INCLUDE ("mention_id") WHERE "retired_at" IS NULL;
CREATE INDEX CONCURRENTLY IF NOT EXISTS "hadiths_gate_order_idx" ON "hadiths" ("id")
  INCLUDE ("collection_id", "tradition_id", "collection_sort_key", "hadith_no_int", "retired_at", "quality_excluded", "source_text_status", "arabic_sha256");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "chains_live_branch_idx" ON "chains" ("id") INCLUDE ("branch") WHERE "retired_at" IS NULL;

RESET maintenance_work_mem;

-- Size check:
-- SELECT pg_size_pretty(pg_relation_size('hadiths_text_ar_normalized_trgm_idx'));
