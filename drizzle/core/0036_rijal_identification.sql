ALTER TYPE "public"."mention_candidate_basis" ADD VALUE 'rijal_identification' BEFORE 'father_of_previous';
--> statement-breakpoint
-- 0036: owner-requested, rijal-cited identity corrections (src/db/AGENTS.md §Chain builder, 0036). Expand only: enum value
-- rijal_identification above; public_chain_mention_candidates_v2 counts it as a tier basis (compared as text: the value is
-- new in this transaction). Same body as 0016 otherwise.
CREATE OR REPLACE VIEW "public_chain_mention_candidates_v2" AS
SELECT l.id                                               AS mention_id,
       l.chain_id,
       l.hadith_id,
       c.narrator_id,
       c.basis,
       c.detail,
       c.source_ref,
       c.source_assertion_origin,
       (c.basis::text IN ('source_index_confirmed_by_text', 'source_hadith_kg_confirmed_by_text',
                          'source_riwayat_confirmed_by_text', 'imam_kunya_convention', 'named_in_opening_isnad',
                          'edition_identification', 'rijal_identification')
        AND n.placeholder_reason IS NULL
        AND coalesce(c.source_assertion_origin, '') <> 'riwayat_automatic_linking'
        AND p.label_reason IS NULL)                       AS tier_basis
FROM public_chain_links l
JOIN chain_mention_candidates c ON c.mention_id = l.id AND c.retired_at IS NULL
JOIN narrators n ON n.id = c.narrator_id AND n.retired_at IS NULL
LEFT JOIN narrator_source_profiles p ON p.narrator_id = n.id AND p.retired_at IS NULL
UNION ALL
SELECT l.id,
       l.chain_id,
       l.hadith_id,
       d.target_narrator_id,
       'reviewer_decision'::mention_candidate_basis,
       d.decision_kind::text,
       NULL,
       NULL,
       true
FROM public_chain_links l
JOIN chain_mentions m ON m.id = l.id
JOIN narrator_surface_decisions d
  ON d.id = m.decision_id AND d.retired_at IS NULL AND d.target_narrator_id IS NOT NULL
JOIN narrators n ON n.id = d.target_narrator_id AND n.retired_at IS NULL;
