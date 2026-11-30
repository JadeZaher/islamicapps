-- 0034: estimated lifespan bounds (owner ruling 2026-11-30: widest window; estimated, cited, labelled). See src/scripts/db/context-gaps/AGENTS.md §Lifespans.
CREATE TABLE "narrator_lifespan_estimates" (
	"id" text PRIMARY KEY NOT NULL,
	"narrator_id" text NOT NULL,
	"bound" text NOT NULL,
	"year_hijri" integer NOT NULL,
	"basis" text NOT NULL,
	"reasoning" text NOT NULL,
	"citation_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"review_state" "evidence_review_state" DEFAULT 'candidate_only' NOT NULL,
	"run_id" text,
	"agent_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "narrator_lifespan_estimates_bound_check" CHECK ("narrator_lifespan_estimates"."bound" in ('start', 'end')),
	CONSTRAINT "narrator_lifespan_estimates_basis_check" CHECK ("narrator_lifespan_estimates"."basis" in ('tabaqa', 'teacher_death', 'student_death', 'earliest_report', 'latest_report', 'typical_lifespan', 'companion', 'stated_age')),
	CONSTRAINT "narrator_lifespan_estimates_citations_check" CHECK (cardinality("narrator_lifespan_estimates"."citation_ids") > 0)
);
--> statement-breakpoint
ALTER TABLE "narrator_lifespan_estimates" ADD CONSTRAINT "narrator_lifespan_estimates_narrator_id_fk" FOREIGN KEY ("narrator_id") REFERENCES "public"."narrators"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "narrator_lifespan_estimates_live_key" ON "narrator_lifespan_estimates" USING btree ("narrator_id","bound") WHERE "narrator_lifespan_estimates"."retired_at" is null;--> statement-breakpoint
-- The gap-fill role writes estimates (see src/db/ops/gapfill-writer-role.sql); no-op where the role is absent.
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gapfill_writer') THEN
  GRANT SELECT, INSERT, UPDATE ON "narrator_lifespan_estimates" TO gapfill_writer;
END IF; END $$;
