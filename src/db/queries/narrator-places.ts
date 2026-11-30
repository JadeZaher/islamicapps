/**
 * Narrator places detail: residences, cited place links and affiliations, each with the quote that justifies it, plus
 * `no_source_found` outcomes. Public uses the timeline gate (publicCitation, PUBLIC_ROW_STATES); see
 * src/scripts/db/context-gaps/AGENTS.md §Tiers and the public gate.
 */
import 'server-only';
import { sql, type SQL } from 'drizzle-orm';
import { rows } from './sql-helpers';
import { fieldReviewed, PUBLIC_ROW_STATES, publicCitation } from './timeline';
import { toItem } from './narrator-places-rules';
import type { NarratorPlaces } from './timeline-contracts';
import { isCuratorVisibility, type ReadVisibility } from './visibility';

type Row = Record<string, unknown>;

const CITATION_COLUMNS = sql`c.id as c_id, c.quote_ar, c.quote_en, c.locator as c_locator, c.volume as c_volume, c.page as c_page,
  coalesce(nullif(trim(c.url), ''), nullif(trim(ed.url), '')) as c_url, c.review_state::text as c_state, c.claim_meta,
  bw.title as work_title, bw.title_ar as work_title_ar, bw.author as work_author,
  nullif(concat_ws(', ', ed.editor, ed.publisher, ed.year), '') as edition`;

const CITATION_JOINS = (alias: string, review: boolean): SQL => sql`
  left join citations c on c.id = ${sql.raw(alias)}.citation_id and c.retired_at is null ${review ? sql`` : sql`and ${publicCitation('c')}`}
  left join bibliographic_works bw on bw.id = c.work_id and bw.retired_at is null
  left join editions ed on ed.id = c.edition_id and ed.retired_at is null`;

const QID = sql`(select e.external_id from entity_external_ids e where e.entity_kind = 'location' and e.entity_id = l.id and e.scheme = 'wikidata' and e.retired_at is null limit 1)`;

export async function getNarratorPlaces(narratorId: string, visibility: ReadVisibility): Promise<NarratorPlaces> {
  const review = isCuratorVisibility(visibility);
  const residences = await rows<Row>(sql`
    select nr.id, nr.role, nr.location_id, l.name as place_name, l.name_arabic as place_name_ar, l.latitude, l.longitude, ${QID} as qid,
           null::text as label, nr.year_min, nr.year_max, nr.review_state::text as review_state, ${CITATION_COLUMNS}
    from narrator_residences nr join locations l on l.id = nr.location_id and l.retired_at is null
    ${CITATION_JOINS('nr', review)}
    where nr.narrator_id = ${narratorId} and nr.retired_at is null
      ${review ? sql`` : sql`and nr.review_state in ${PUBLIC_ROW_STATES} and c.id is not null`}
    order by nr.year_min nulls last, l.name`);
  const links = await rows<Row>(sql`
    select nl.id::text as id, nl.relation::text as role, nl.location_id, l.name as place_name, l.name_arabic as place_name_ar, l.latitude, l.longitude,
           ${QID} as qid, null::text as label, null::int as year_min, null::int as year_max,
           case when ${fieldReviewed('n', 'locations')} then 'agent_reviewed' else c.review_state::text end as review_state, ${CITATION_COLUMNS}
    from narrator_locations nl join locations l on l.id = nl.location_id and l.retired_at is null
    join narrators n on n.id = nl.narrator_id
    ${CITATION_JOINS('nl', review)}
    where nl.narrator_id = ${narratorId} and nl.retired_at is null
      ${review ? sql`` : sql`and c.id is not null and (l.verification_status in ${PUBLIC_ROW_STATES} or ${fieldReviewed('n', 'locations')})`}
    order by l.name`);
  const affiliations = await rows<Row>(sql`
    select na.id, na.kind as role, null::text as location_id, null::text as place_name, null::text as place_name_ar, null::float as latitude,
           null::float as longitude, null::text as qid, na.label, null::int as year_min, null::int as year_max, na.review_state::text as review_state, ${CITATION_COLUMNS}
    from narrator_affiliations na ${CITATION_JOINS('na', review)}
    where na.narrator_id = ${narratorId} and na.retired_at is null
      ${review ? sql`` : sql`and na.review_state in ${PUBLIC_ROW_STATES} and c.id is not null`}
    order by na.kind, na.label`);
  const outcomes = await rows<{ field: string; searched_sources: unknown }>(sql`
    select field, searched_sources from context_gap_outcomes
    where subject_kind = 'narrator' and subject_id = ${narratorId} and retired_at is null and outcome = 'no_source_found'
      and field in ('residences', 'locations', 'affiliations')`);
  return {
    items: [...residences.map((row) => toItem('residence', row)), ...links.map((row) => toItem('link', row)), ...affiliations.map((row) => toItem('affiliation', row))],
    searched: outcomes.map((row) => ({ field: row.field, sources: Array.isArray(row.searched_sources) ? row.searched_sources.map(String) : [] })),
  };
}
