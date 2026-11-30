-- 0031: gap-fill claim metadata on citations and external authority ids (Wikidata/al-Thurayya). See src/scripts/db/context-gaps/AGENTS.md.
CREATE TABLE "entity_external_ids" (
	"id" text PRIMARY KEY NOT NULL,
	"entity_kind" text NOT NULL,
	"entity_id" text NOT NULL,
	"scheme" text NOT NULL,
	"external_id" text NOT NULL,
	"citation_id" text,
	"run_id" text,
	"agent_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone,
	CONSTRAINT "entity_external_ids_entity_kind_check" CHECK ("entity_external_ids"."entity_kind" in ('narrator', 'location')),
	CONSTRAINT "entity_external_ids_scheme_check" CHECK ("entity_external_ids"."scheme" in ('wikidata', 'thurayya'))
);
--> statement-breakpoint
ALTER TABLE "citations" ADD COLUMN "claim_meta" jsonb;--> statement-breakpoint
ALTER TABLE "entity_external_ids" ADD CONSTRAINT "entity_external_ids_citation_id_fk" FOREIGN KEY ("citation_id") REFERENCES "public"."citations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "entity_external_ids_live_key" ON "entity_external_ids" USING btree ("entity_kind","entity_id","scheme") WHERE "entity_external_ids"."retired_at" is null;--> statement-breakpoint
ALTER TABLE "citations" ADD CONSTRAINT "citations_claim_meta_check" CHECK ("citations"."claim_meta" is null or jsonb_typeof("citations"."claim_meta") = 'object');