/** Multi-axis timelines and cultural-contact grid tables (0025): tracks, place snapshots, narrator residences/affiliations, and cited external-tradition parallels. */
import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex } from 'drizzle-orm/pg-core';
import { pipelineBookkeeping, pipelineBookkeepingForeignKeys, restrictForeignKey } from './columns';
import { hadiths } from './corpus';
import { evidenceReviewStateEnum, israIliyyatStatusEnum } from './enums';
import { citations } from './evidence';
import { locations } from './history';
import { narrators } from './narrators';

/** A thematic timeline track for grouping historical, political, technological, intellectual, or demographic events. */
export const timelineTracks = pgTable(
  'timeline_tracks',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    category: text('category').notNull(),
    scope: text('scope').notNull(),
    description: text('description'),
    ...pipelineBookkeeping(),
  },
  (table) => [
    unique('timeline_tracks_slug_key').on(table.slug),
    check(
      'timeline_tracks_category_check',
      sql`${table.category} in ('political', 'world_event', 'technological', 'intellectual_movement', 'demographic_shift', 'legal_theological', 'trade_pilgrimage', 'social_gender_norms', 'myths_literature_art', 'food_agriculture_ecology', 'economic_tensions')`,
    ),
    check('timeline_tracks_scope_check', sql`${table.scope} in ('global', 'regional', 'city')`),
    index('timeline_tracks_category_idx').on(table.category),
    ...pipelineBookkeepingForeignKeys('timeline_tracks', table),
  ],
);

/** Time-sliced demographic, political, religious, and ethnographic profile of a location. */
export const placeSnapshots = pgTable(
  'place_snapshots',
  {
    id: text('id').primaryKey(),
    locationId: text('location_id').notNull(),
    yearMin: integer('year_min'),
    yearMax: integer('year_max'),
    precision: text('precision'),
    polityOrRuler: text('polity_or_ruler'),
    dominantSchools: text('dominant_schools').array().notNull().default(sql`'{}'::text[]`),
    religiousCommunities: jsonb('religious_communities').notNull().default(sql`'{}'::jsonb`),
    languages: text('languages').array().notNull().default(sql`'{}'::text[]`),
    ethnographicNotes: text('ethnographic_notes'),
    socialNorms: jsonb('social_norms'),
    materialCulture: jsonb('material_culture'),
    citationId: text('citation_id').notNull(),
    reviewState: evidenceReviewStateEnum('review_state').notNull().default('candidate_only'),
    ...pipelineBookkeeping(),
  },
  (table) => [
    restrictForeignKey('place_snapshots_location_id_fk', table.locationId, locations.id),
    restrictForeignKey('place_snapshots_citation_id_fk', table.citationId, citations.id),
    check(
      'place_snapshots_year_range_check',
      sql`${table.yearMin} is null or ${table.yearMax} is null or ${table.yearMax} >= ${table.yearMin}`,
    ),
    check(
      'place_snapshots_religious_communities_check',
      sql`jsonb_typeof(${table.religiousCommunities}) = 'object'`,
    ),
    index('place_snapshots_location_id_idx').on(table.locationId),
    index('place_snapshots_year_range_idx').on(table.yearMin, table.yearMax),
    index('place_snapshots_location_year_range_idx').on(table.locationId, table.yearMin, table.yearMax),
    index('place_snapshots_citation_id_idx').on(table.citationId),
    index('place_snapshots_review_state_idx').on(table.reviewState),
    ...pipelineBookkeepingForeignKeys('place_snapshots', table),
  ],
);

/** Attested residence, study, teaching, office, or rihla visit of a narrator at a location over a time range. */
export const narratorResidences = pgTable(
  'narrator_residences',
  {
    id: text('id').primaryKey(),
    narratorId: text('narrator_id').notNull(),
    locationId: text('location_id').notNull(),
    yearMin: integer('year_min'),
    yearMax: integer('year_max'),
    precision: text('precision'),
    role: text('role').notNull(),
    citationId: text('citation_id').notNull(),
    reviewState: evidenceReviewStateEnum('review_state').notNull().default('candidate_only'),
    ...pipelineBookkeeping(),
  },
  (table) => [
    restrictForeignKey('narrator_residences_narrator_id_fk', table.narratorId, narrators.id),
    restrictForeignKey('narrator_residences_location_id_fk', table.locationId, locations.id),
    restrictForeignKey('narrator_residences_citation_id_fk', table.citationId, citations.id),
    check(
      'narrator_residences_year_range_check',
      sql`${table.yearMin} is null or ${table.yearMax} is null or ${table.yearMax} >= ${table.yearMin}`,
    ),
    check(
      'narrator_residences_role_check',
      sql`${table.role} in ('born', 'studied', 'taught', 'qadi', 'governor', 'rihla_visit', 'died', 'resided')`,
    ),
    index('narrator_residences_narrator_id_idx').on(table.narratorId),
    index('narrator_residences_location_id_idx').on(table.locationId),
    index('narrator_residences_year_range_idx').on(table.yearMin, table.yearMax),
    index('narrator_residences_citation_id_idx').on(table.citationId),
    index('narrator_residences_review_state_idx').on(table.reviewState),
    ...pipelineBookkeepingForeignKeys('narrator_residences', table),
  ],
);

/** Attested social, tribal, scholarly, political, or professional affiliation of a narrator. */
export const narratorAffiliations = pgTable(
  'narrator_affiliations',
  {
    id: text('id').primaryKey(),
    narratorId: text('narrator_id').notNull(),
    kind: text('kind').notNull(),
    label: text('label').notNull(),
    note: text('note'),
    citationId: text('citation_id').notNull(),
    reviewState: evidenceReviewStateEnum('review_state').notNull().default('candidate_only'),
    ...pipelineBookkeeping(),
  },
  (table) => [
    restrictForeignKey('narrator_affiliations_narrator_id_fk', table.narratorId, narrators.id),
    restrictForeignKey('narrator_affiliations_citation_id_fk', table.citationId, citations.id),
    check(
      'narrator_affiliations_kind_check',
      sql`${table.kind} in ('tribe', 'mawla_of', 'legal_school', 'theological_tendency', 'political_faction', 'convert_background', 'profession')`,
    ),
    index('narrator_affiliations_narrator_id_idx').on(table.narratorId),
    index('narrator_affiliations_kind_idx').on(table.kind),
    index('narrator_affiliations_citation_id_idx').on(table.citationId),
    index('narrator_affiliations_review_state_idx').on(table.reviewState),
    ...pipelineBookkeepingForeignKeys('narrator_affiliations', table),
  ],
);

/** Cited scholarly observation of an external-tradition parallel or Isra'iliyyat motif for a hadith. */
export const externalTraditionParallels = pgTable(
  'external_tradition_parallels',
  {
    id: text('id').primaryKey(),
    hadithId: text('hadith_id').notNull(),
    traditionSource: text('tradition_source').notNull(),
    relationType: text('relation_type').notNull(),
    sourceWork: text('source_work').notNull(),
    locator: text('locator'),
    note: text('note'),
    citationId: text('citation_id').notNull(),
    reviewState: evidenceReviewStateEnum('review_state').notNull().default('candidate_only'),
    /** 0035: the clause of the report the external text parallels (a substring of hadiths.text_ar, diacritic-folded), bound to the Arabic by hash. */
    hadithQuoteAr: text('hadith_quote_ar'),
    boundArabicSha256: text('bound_arabic_sha256'),
    /** 0035: classical tripartite verdict on the parallel (agrees with / contradicts / is silent about our sources); NULL = not assessed. */
    israIliyyatStatus: israIliyyatStatusEnum('isra_iliyyat_status'),
    ...pipelineBookkeeping(),
  },
  (table) => [
    restrictForeignKey('external_tradition_parallels_hadith_id_fk', table.hadithId, hadiths.id),
    restrictForeignKey('external_tradition_parallels_citation_id_fk', table.citationId, citations.id),
    check(
      'external_tradition_parallels_tradition_source_check',
      sql`${table.traditionSource} in ('biblical', 'midrash_talmud', 'syriac_christian', 'sasanian_andarz', 'pre_islamic_poetry', 'ancient_near_eastern_myth', 'arabian_folklore', 'greco_roman', 'poetry_adab', 'other')`,
    ),
    check(
      'external_tradition_parallels_relation_type_check',
      sql`${table.relationType} in ('direct_quote', 'structural_parallel', 'shared_motif', 'polemical_response')`,
    ),
    index('external_tradition_parallels_hadith_id_idx').on(table.hadithId),
    index('external_tradition_parallels_tradition_source_idx').on(table.traditionSource),
    index('external_tradition_parallels_citation_id_idx').on(table.citationId),
    index('external_tradition_parallels_review_state_idx').on(table.reviewState),
    ...pipelineBookkeepingForeignKeys('external_tradition_parallels', table),
  ],
);

/** Context fields a narrator-level review flag can cover (0030). */
export const NARRATOR_REVIEW_FIELDS = ['dates', 'bio', 'residences', 'locations', 'affiliations', 'teachers_students'] as const;

/**
 * Per-narrator, per-field review flag (0030): `agent_reviewed` is a publishable tier the public timeline gate accepts,
 * labelled "Agent reviewed". Written by `gapfill-cli review` after the quote re-verifies; see src/scripts/db/context-gaps/AGENTS.md.
 */
export const narratorFieldReviews = pgTable(
  'narrator_field_reviews',
  {
    id: text('id').primaryKey(),
    narratorId: text('narrator_id').notNull(),
    field: text('field').notNull(),
    tier: text('tier').notNull(),
    citationIds: text('citation_ids').array().notNull().default(sql`'{}'::text[]`),
    reviewer: text('reviewer').notNull(),
    runId: text('run_id'),
    note: text('note'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }).notNull().defaultNow(),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
  },
  (table) => [
    restrictForeignKey('narrator_field_reviews_narrator_id_fk', table.narratorId, narrators.id),
    check(
      'narrator_field_reviews_field_check',
      sql`${table.field} in ('dates', 'bio', 'residences', 'locations', 'affiliations', 'teachers_students')`,
    ),
    check('narrator_field_reviews_tier_check', sql`${table.tier} in ('agent_reviewed', 'human_verified')`),
    uniqueIndex('narrator_field_reviews_live_key').on(table.narratorId, table.field).where(sql`${table.retiredAt} is null`),
  ],
);

/**
 * Recorded outcome per gap-fill subject and field (0030): `filled` with the written row ids, or `no_source_found` with the
 * sources searched. A packet is done only when every field has an outcome; nothing is silent.
 */
export const contextGapOutcomes = pgTable(
  'context_gap_outcomes',
  {
    id: text('id').primaryKey(),
    subjectKind: text('subject_kind').notNull(),
    subjectId: text('subject_id').notNull(),
    field: text('field').notNull(),
    outcome: text('outcome').notNull(),
    rowIds: text('row_ids').array().notNull().default(sql`'{}'::text[]`),
    searchedSources: jsonb('searched_sources').notNull().default(sql`'[]'::jsonb`),
    runId: text('run_id').notNull(),
    agentId: text('agent_id').notNull(),
    note: text('note'),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
  },
  (table) => [
    check('context_gap_outcomes_subject_kind_check', sql`${table.subjectKind} in ('narrator', 'topic')`),
    check('context_gap_outcomes_outcome_check', sql`${table.outcome} in ('filled', 'no_source_found')`),
    check('context_gap_outcomes_searched_sources_check', sql`jsonb_typeof(${table.searchedSources}) = 'array'`),
    uniqueIndex('context_gap_outcomes_live_key')
      .on(table.subjectKind, table.subjectId, table.field)
      .where(sql`${table.retiredAt} is null`),
    index('context_gap_outcomes_run_idx').on(table.runId),
  ],
);

/** Append-only ledger of gap-fill writes (0030): which run and agent created, edited or reviewed which row. */
export const contextGapWrites = pgTable(
  'context_gap_writes',
  {
    id: text('id').primaryKey(),
    rowTable: text('row_table').notNull(),
    rowId: text('row_id').notNull(),
    action: text('action').notNull(),
    runId: text('run_id').notNull(),
    agentId: text('agent_id').notNull(),
    detail: jsonb('detail'),
    writtenAt: timestamp('written_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('context_gap_writes_action_check', sql`${table.action} in ('create', 'edit', 'review', 'reject')`),
    index('context_gap_writes_row_idx').on(table.rowTable, table.rowId),
    index('context_gap_writes_run_idx').on(table.runId),
  ],
);

/** External authority ids (Wikidata QID, al-Thurayya key) matched to a narrator or location, with the citation that shows the match (0031). */
export const entityExternalIds = pgTable(
  'entity_external_ids',
  {
    id: text('id').primaryKey(),
    entityKind: text('entity_kind').notNull(),
    entityId: text('entity_id').notNull(),
    scheme: text('scheme').notNull(),
    externalId: text('external_id').notNull(),
    citationId: text('citation_id'),
    runId: text('run_id'),
    agentId: text('agent_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
  },
  (table) => [
    restrictForeignKey('entity_external_ids_citation_id_fk', table.citationId, citations.id),
    check('entity_external_ids_entity_kind_check', sql`${table.entityKind} in ('narrator', 'location')`),
    check('entity_external_ids_scheme_check', sql`${table.scheme} in ('wikidata', 'thurayya')`),
    uniqueIndex('entity_external_ids_live_key')
      .on(table.entityKind, table.entityId, table.scheme)
      .where(sql`${table.retiredAt} is null`),
  ],
);

/** Evidence kinds an estimated lifespan bound may rest on (0034). */
export const LIFESPAN_ESTIMATE_BASES = ['tabaqa', 'teacher_death', 'student_death', 'earliest_report', 'latest_report', 'typical_lifespan', 'companion', 'stated_age'] as const;

/**
 * Estimated lifespan bound (0034): `start` = earliest possible start (birth or active start), `end` = latest estimated
 * death, used only where no cited year exists. Shown as "estimated" on the page; publishable once agent/human reviewed.
 * See src/scripts/db/context-gaps/AGENTS.md §Lifespans.
 */
export const narratorLifespanEstimates = pgTable(
  'narrator_lifespan_estimates',
  {
    id: text('id').primaryKey(),
    narratorId: text('narrator_id').notNull(),
    bound: text('bound').notNull(),
    yearHijri: integer('year_hijri').notNull(),
    basis: text('basis').notNull(),
    reasoning: text('reasoning').notNull(),
    citationIds: text('citation_ids').array().notNull().default(sql`'{}'::text[]`),
    reviewState: evidenceReviewStateEnum('review_state').notNull().default('candidate_only'),
    runId: text('run_id'),
    agentId: text('agent_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
  },
  (table) => [
    restrictForeignKey('narrator_lifespan_estimates_narrator_id_fk', table.narratorId, narrators.id),
    check('narrator_lifespan_estimates_bound_check', sql`${table.bound} in ('start', 'end')`),
    check(
      'narrator_lifespan_estimates_basis_check',
      sql`${table.basis} in ('tabaqa', 'teacher_death', 'student_death', 'earliest_report', 'latest_report', 'typical_lifespan', 'companion', 'stated_age')`,
    ),
    check('narrator_lifespan_estimates_citations_check', sql`cardinality(${table.citationIds}) > 0`),
    uniqueIndex('narrator_lifespan_estimates_live_key').on(table.narratorId, table.bound).where(sql`${table.retiredAt} is null`),
  ],
);
