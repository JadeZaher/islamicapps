ALTER TABLE "external_tradition_parallels" ADD COLUMN "hadith_quote_ar" text;--> statement-breakpoint
ALTER TABLE "external_tradition_parallels" ADD COLUMN "bound_arabic_sha256" text;--> statement-breakpoint
ALTER TABLE "external_tradition_parallels" ADD COLUMN "isra_iliyyat_status" "isra_iliyyat_status";--> statement-breakpoint
ALTER TABLE "hadith_motif_tags" ADD COLUMN "quote_ar" text;--> statement-breakpoint
ALTER TABLE "hadith_motif_tags" ADD COLUMN "bound_arabic_sha256" text;--> statement-breakpoint
ALTER TABLE "hadith_motif_tags" ADD COLUMN "review_state" "evidence_review_state" DEFAULT 'candidate_only' NOT NULL;--> statement-breakpoint
ALTER TABLE "hadith_motif_tags" ADD COLUMN "run_id" text;--> statement-breakpoint
ALTER TABLE "hadith_motif_tags" ADD COLUMN "agent_id" text;--> statement-breakpoint
ALTER TABLE "hadith_motif_tags" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
-- 0035: report context lane (motifs and cited parallels read from what a report says). See src/scripts/db/context-gaps/AGENTS.md §Report context.
-- The gap-fill role writes them (src/db/ops/gapfill-writer-role.sql); no-op where the role is absent.
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gapfill_writer') THEN
  GRANT SELECT ON "motif_tags", "hadith_motif_tags", "hadiths" TO gapfill_writer;
  GRANT INSERT ON "motif_tags" TO gapfill_writer;
  GRANT INSERT, UPDATE ON "hadith_motif_tags", "external_tradition_parallels" TO gapfill_writer;
  EXECUTE format('GRANT USAGE ON SEQUENCE %s TO gapfill_writer', pg_get_serial_sequence('hadith_motif_tags', 'id'));
END IF; END $$;
