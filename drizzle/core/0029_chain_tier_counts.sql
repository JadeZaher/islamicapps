-- 0029 (2026-11-29, src/db/queries/AGENTS.md §Chain tier counts, §Planner traps): additive. The /method tier counts become a
-- write-maintained aggregate (no read-time TTL cache): statement triggers on every input mark it stale, writers and the first
-- reader after a write rebuild it. Narrow covering indexes make the narrator appearance and search paths index-only.
CREATE TABLE "chain_tier_counts" (
	"tradition_code" text NOT NULL,
	"tier" text NOT NULL,
	"n" integer NOT NULL,
	CONSTRAINT "chain_tier_counts_tradition_code_tier_pk" PRIMARY KEY("tradition_code","tier")
);
--> statement-breakpoint
CREATE TABLE "chain_tier_counts_state" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"stale" boolean DEFAULT true NOT NULL,
	"refreshed_at" timestamp with time zone,
	CONSTRAINT "chain_tier_counts_state_singleton_check" CHECK ("chain_tier_counts_state"."singleton")
);

--> statement-breakpoint
INSERT INTO "chain_tier_counts_state" ("singleton", "stale") VALUES (true, true) ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- One tier per live public chain, plus one 'no_chain_by_reading' per report whose applied reading retired its chains.
-- The body of src/db/queries/chain-tiers.ts before 0029 (its comments explain the left joins).
CREATE OR REPLACE FUNCTION "chain_tier_counts_live"()
RETURNS TABLE (tradition_code text, tier text, n integer)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT t.code::text, x.tier, count(*)::int
  FROM (
    SELECT h.tradition_id,
           CASE WHEN c.structure_status = 'verified_by_reviewer' THEN 'verified_by_person'
                WHEN c.structure_status = 'read_by_model' AND d.ai_review IS NOT NULL AND d.ai_disputed IS NULL AND w.has_match THEN 'agent_verified'
                WHEN c.structure_status = 'read_by_model' AND (d.ai_review IS NOT NULL OR d.ai_corrected IS NOT NULL) AND d.ai_disputed IS NULL THEN 'agent_reviewed'
                WHEN c.structure_status = 'read_by_model' THEN 'read_by_two_models'
                WHEN c.structure_status = 'uncertain' THEN 'rule_uncertain'
                ELSE 'rule_checked' END AS tier
    FROM chains c
    JOIN public_hadiths h ON h.id = c.hadith_id
    LEFT JOIN chain_fixes f ON f.id = c.chain_fix_id AND f.arabic_sha256 = h.arabic_sha256
    LEFT JOIN chain_fix_decisions d ON d.fix_id = f.id AND d.retired_at IS NULL AND d.effect IS NOT NULL
    LEFT JOIN LATERAL (
      SELECT EXISTS (SELECT 1 FROM chain_fix_witness_matches m
                     WHERE m.fix_id = f.id AND m.retired_at IS NULL AND m.matched AND m.reader_text_sha256 = f.reader_text_sha256) AS has_match
      WHERE d.fix_id IS NOT NULL
    ) w ON true
    WHERE c.retired_at IS NULL
    UNION ALL
    SELECT h.tradition_id, 'no_chain_by_reading'
    FROM public_chain_fix_dispositions d JOIN hadiths h ON h.id = d.hadith_id
  ) x
  JOIN traditions t ON t.id = x.tradition_id
  GROUP BY 1, 2
$$;
--> statement-breakpoint

-- Rebuilds chain_tier_counts when it is stale. Takes the state row FOR UPDATE SKIP LOCKED, so it never waits: a writer that has
-- marked the counts stale and not committed holds that row, and the rebuild is skipped (returns false) until it commits. The
-- rebuild's snapshot is taken after the row lock, so every write that marked the counts stale before it is in the counts; a
-- write committing later marks them stale again. Also skipped while a load or migration holds the data-write lock (shared try).
CREATE OR REPLACE FUNCTION "refresh_chain_tier_counts"()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT pg_try_advisory_xact_lock_shared(4741100001) THEN
    RETURN false;
  END IF;
  PERFORM 1 FROM chain_tier_counts_state WHERE stale FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE chain_tier_counts_state SET stale = false, refreshed_at = now();
  DELETE FROM chain_tier_counts;
  INSERT INTO chain_tier_counts (tradition_code, tier, n) SELECT * FROM chain_tier_counts_live();
  RETURN true;
END;
$$;
--> statement-breakpoint

-- What /method reads: the stored counts when current; else rebuilds them if it can, or answers live without writing.
CREATE OR REPLACE FUNCTION "chain_tier_counts_current"()
RETURNS TABLE (tradition_code text, tier text, n integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM chain_tier_counts_state WHERE NOT stale) OR refresh_chain_tier_counts() THEN
    RETURN QUERY SELECT c.tradition_code, c.tier, c.n FROM chain_tier_counts c;
  ELSE
    RETURN QUERY SELECT * FROM chain_tier_counts_live();
  END IF;
END;
$$;
--> statement-breakpoint

-- Statement trigger: any write to a tier input marks the counts stale (a no-op once they are). SECURITY DEFINER so any writer may.
CREATE OR REPLACE FUNCTION "mark_chain_tier_counts_stale"()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE chain_tier_counts_state SET stale = true WHERE NOT stale;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "refresh_chain_tier_counts"() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chain_tier_counts_current"() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "mark_chain_tier_counts_stale"() FROM PUBLIC;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "chains_marks_chain_tier_counts" ON "chains";
--> statement-breakpoint
CREATE TRIGGER "chains_marks_chain_tier_counts" AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "chains"
  FOR EACH STATEMENT EXECUTE FUNCTION mark_chain_tier_counts_stale();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "hadiths_marks_chain_tier_counts" ON "hadiths";
--> statement-breakpoint
CREATE TRIGGER "hadiths_marks_chain_tier_counts" AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "hadiths"
  FOR EACH STATEMENT EXECUTE FUNCTION mark_chain_tier_counts_stale();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "collections_marks_chain_tier_counts" ON "collections";
--> statement-breakpoint
CREATE TRIGGER "collections_marks_chain_tier_counts" AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "collections"
  FOR EACH STATEMENT EXECUTE FUNCTION mark_chain_tier_counts_stale();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "collection_rights_marks_chain_tier_counts" ON "collection_rights";
--> statement-breakpoint
CREATE TRIGGER "collection_rights_marks_chain_tier_counts" AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "collection_rights"
  FOR EACH STATEMENT EXECUTE FUNCTION mark_chain_tier_counts_stale();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "dataset_versions_marks_chain_tier_counts" ON "dataset_versions";
--> statement-breakpoint
CREATE TRIGGER "dataset_versions_marks_chain_tier_counts" AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "dataset_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION mark_chain_tier_counts_stale();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "traditions_marks_chain_tier_counts" ON "traditions";
--> statement-breakpoint
CREATE TRIGGER "traditions_marks_chain_tier_counts" AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "traditions"
  FOR EACH STATEMENT EXECUTE FUNCTION mark_chain_tier_counts_stale();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "chain_fixes_marks_chain_tier_counts" ON "chain_fixes";
--> statement-breakpoint
CREATE TRIGGER "chain_fixes_marks_chain_tier_counts" AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "chain_fixes"
  FOR EACH STATEMENT EXECUTE FUNCTION mark_chain_tier_counts_stale();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "chain_fix_decisions_marks_chain_tier_counts" ON "chain_fix_decisions";
--> statement-breakpoint
CREATE TRIGGER "chain_fix_decisions_marks_chain_tier_counts" AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "chain_fix_decisions"
  FOR EACH STATEMENT EXECUTE FUNCTION mark_chain_tier_counts_stale();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "chain_fix_witness_matches_marks_chain_tier_counts" ON "chain_fix_witness_matches";
--> statement-breakpoint
CREATE TRIGGER "chain_fix_witness_matches_marks_chain_tier_counts" AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "chain_fix_witness_matches"
  FOR EACH STATEMENT EXECUTE FUNCTION mark_chain_tier_counts_stale();
--> statement-breakpoint
DROP TRIGGER IF EXISTS "chain_fix_applications_marks_chain_tier_counts" ON "chain_fix_applications";
--> statement-breakpoint
CREATE TRIGGER "chain_fix_applications_marks_chain_tier_counts" AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON "chain_fix_applications"
  FOR EACH STATEMENT EXECUTE FUNCTION mark_chain_tier_counts_stale();
--> statement-breakpoint

-- Narrow covering indexes (index-only scans). On production they were built CONCURRENTLY first (src/db/ops/indexes-heavy.sql),
-- so these are no-ops there; elsewhere they build inside the migration (small tables).
CREATE INDEX IF NOT EXISTS "chain_mentions_narrator_page_idx" ON "chain_mentions" ("narrator_id")
  INCLUDE ("id", "hadith_id", "chain_id", "position") WHERE "retired_at" IS NULL AND "narrator_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chain_mention_candidates_narrator_page_idx" ON "chain_mention_candidates" ("narrator_id")
  INCLUDE ("mention_id") WHERE "retired_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hadiths_gate_order_idx" ON "hadiths" ("id")
  INCLUDE ("collection_id", "tradition_id", "collection_sort_key", "hadith_no_int", "retired_at", "quality_excluded", "source_text_status", "arabic_sha256");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chains_live_branch_idx" ON "chains" ("id") INCLUDE ("branch") WHERE "retired_at" IS NULL;
--> statement-breakpoint
-- Never analyzed before 2026-11-29 (34 rows, below the autovacuum threshold): the planner read it as one row and hashed the corpus.
ANALYZE "collection_rights";
