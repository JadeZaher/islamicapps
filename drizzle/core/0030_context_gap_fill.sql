-- 0030 context gap-fill: an "agent_reviewed" publishable tier, per-narrator field review flags, gap outcomes and a
-- write ledger. Comparisons against the new enum labels use ::text because the migrator runs every pending migration
-- in one transaction and Postgres forbids using a label added by ADD VALUE before that transaction commits.
-- See src/scripts/db/context-gaps/AGENTS.md.
ALTER TYPE "public"."evidence_review_state" ADD VALUE IF NOT EXISTS 'agent_reviewed';--> statement-breakpoint
ALTER TYPE "public"."event_verification" ADD VALUE IF NOT EXISTS 'agent_reviewed';--> statement-breakpoint
ALTER TABLE "historical_events" DROP CONSTRAINT "historical_events_publication_gate_check";--> statement-breakpoint
ALTER TABLE "historical_events" ADD CONSTRAINT "historical_events_publication_gate_check" CHECK (not "historical_events"."publication_ready" or ("historical_events"."verification_status"::text in ('human_verified', 'source_verified', 'agent_reviewed') and nullif(trim("historical_events"."citation_source"), '') is not null and (nullif(trim("historical_events"."citation_locator"), '') is not null or nullif(trim("historical_events"."citation_url"), '') is not null)));--> statement-breakpoint

-- published_historical_events: as 0003, plus agent_reviewed events whose citation is agent_reviewed AND quote-verified
-- (checksummed source file + quote recorded). Explicit column list = the 0003 shape (e.* now has later columns).
CREATE OR REPLACE VIEW "published_historical_events" AS
SELECT e.id, e.title, e.title_arabic, e.description, e.significance, e.start_year_hijri, e.end_year_hijri, e.start_year_gregorian, e.end_year_gregorian, e.category, e.location_name, e.location_id, e.verification_status, e.publication_ready, e.citation_source, e.citation_locator, e.citation_url, e.citation_retrieved_at, e.citation_id, e.origin, e.created_at, e.created_by, e.updated_at, e.updated_by, e.retired_at, e.retired_by,
       e.start_year_hijri                              AS event_start,
       coalesce(e.end_year_hijri, e.start_year_hijri)  AS event_end
FROM historical_events e
WHERE e.retired_at IS NULL
  AND e.start_year_hijri IS NOT NULL
  AND e.publication_ready
  AND e.verification_status::text IN ('human_verified', 'source_verified', 'agent_reviewed')
  AND nullif(trim(e.citation_source), '') IS NOT NULL
  AND (nullif(trim(e.citation_locator), '') IS NOT NULL OR nullif(trim(e.citation_url), '') IS NOT NULL)
  AND (e.citation_id IS NULL OR EXISTS (
        SELECT 1 FROM citations c
        WHERE c.id = e.citation_id
          AND c.retired_at IS NULL
          AND (c.review_state::text IN ('human_verified', 'source_verified')
               OR (c.review_state::text = 'agent_reviewed' AND c.source_sha256 IS NOT NULL AND c.source_file IS NOT NULL
                   AND coalesce(c.quote_ar, c.quote_en) IS NOT NULL))))
  AND (e.verification_status::text <> 'agent_reviewed' OR e.citation_id IS NOT NULL);--> statement-breakpoint

CREATE TABLE "narrator_field_reviews" (
	"id" text PRIMARY KEY NOT NULL,
	"narrator_id" text NOT NULL,
	"field" text NOT NULL,
	"tier" text NOT NULL,
	"citation_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"reviewer" text NOT NULL,
	"run_id" text,
	"note" text,
	"reviewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "narrator_field_reviews_field_check" CHECK ("narrator_field_reviews"."field" in ('dates', 'bio', 'residences', 'locations', 'affiliations', 'teachers_students')),
	CONSTRAINT "narrator_field_reviews_tier_check" CHECK ("narrator_field_reviews"."tier" in ('agent_reviewed', 'human_verified'))
);--> statement-breakpoint
ALTER TABLE "narrator_field_reviews" ADD CONSTRAINT "narrator_field_reviews_narrator_id_fk" FOREIGN KEY ("narrator_id") REFERENCES "public"."narrators"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "narrator_field_reviews_live_key" ON "narrator_field_reviews" USING btree ("narrator_id","field") WHERE "narrator_field_reviews"."retired_at" is null;--> statement-breakpoint

CREATE TABLE "context_gap_outcomes" (
	"id" text PRIMARY KEY NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" text NOT NULL,
	"field" text NOT NULL,
	"outcome" text NOT NULL,
	"row_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"searched_sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"run_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"note" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "context_gap_outcomes_subject_kind_check" CHECK ("context_gap_outcomes"."subject_kind" in ('narrator', 'topic')),
	CONSTRAINT "context_gap_outcomes_outcome_check" CHECK ("context_gap_outcomes"."outcome" in ('filled', 'no_source_found')),
	CONSTRAINT "context_gap_outcomes_searched_sources_check" CHECK (jsonb_typeof("context_gap_outcomes"."searched_sources") = 'array')
);--> statement-breakpoint
CREATE UNIQUE INDEX "context_gap_outcomes_live_key" ON "context_gap_outcomes" USING btree ("subject_kind","subject_id","field") WHERE "context_gap_outcomes"."retired_at" is null;--> statement-breakpoint
CREATE INDEX "context_gap_outcomes_run_idx" ON "context_gap_outcomes" USING btree ("run_id");--> statement-breakpoint

CREATE TABLE "context_gap_writes" (
	"id" text PRIMARY KEY NOT NULL,
	"row_table" text NOT NULL,
	"row_id" text NOT NULL,
	"action" text NOT NULL,
	"run_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"detail" jsonb,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "context_gap_writes_action_check" CHECK ("context_gap_writes"."action" in ('create', 'edit', 'review', 'reject'))
);--> statement-breakpoint
CREATE INDEX "context_gap_writes_row_idx" ON "context_gap_writes" USING btree ("row_table","row_id");--> statement-breakpoint
CREATE INDEX "context_gap_writes_run_idx" ON "context_gap_writes" USING btree ("run_id");
