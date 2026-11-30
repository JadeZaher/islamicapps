-- 0033: citation on narrator_locations (owner ruling 2026-11-29), backfilled from the gap-fill ledger. See src/scripts/db/context-gaps/AGENTS.md.
ALTER TABLE "narrator_locations" ADD COLUMN "citation_id" text;--> statement-breakpoint
ALTER TABLE "narrator_locations" ADD CONSTRAINT "narrator_locations_citation_id_fk" FOREIGN KEY ("citation_id") REFERENCES "public"."citations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Backfill: each gap-fill link takes the citation its newest create/edit ledger row recorded.
UPDATE "narrator_locations" nl SET "citation_id" = w.citation_id
FROM (SELECT DISTINCT ON (row_id) row_id, detail->>'citation_id' AS citation_id FROM "context_gap_writes"
      WHERE row_table = 'narrator_locations' AND action IN ('create', 'edit') AND detail ? 'citation_id'
      ORDER BY row_id, written_at DESC) w
WHERE nl.id::text = w.row_id AND nl.citation_id IS NULL
  AND EXISTS (SELECT 1 FROM "citations" c WHERE c.id = w.citation_id);
