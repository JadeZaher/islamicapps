/**
 * Read-only audit of the narrator-page "Context layers" (src/components/timeline/ContextLayers.tsx): which layers a
 * narrator would see non-empty on the PUBLIC page, why the rest are empty, and which content to add first.
 * Mirrors the public branch of getNarratorTimeline (src/db/queries/timeline.ts); see src/scripts/db/AGENTS.md.
 *
 * Usage:
 *   npx tsx --conditions=react-server src/scripts/db/audit-context-layers.ts --database production --confirm-production
 *   ... --narrator "Jabir Zayd"      (id or name tokens; add --limit 3 to diagnose more matches)
 *   ... --top 30                     (rows in the gap-place / gap-century rankings)
 *
 * SELECT only: every statement runs in a READ ONLY transaction.
 */
import postgres from 'postgres';
import { connectionOptions } from '../../db/connection-options';
import { resolveTargetDatabase } from '../../db/target-database';

type Row = Record<string, unknown>;

/** Public tiers, as timeline.ts since 0030: agent_reviewed is set only by gapfill-cli after the quote re-verifies. */
const REVIEWED = `('human_verified', 'source_verified', 'agent_reviewed')`;
const LAYERS = [
  ['political', 'Political'],
  ['places', 'Places & Demographics'],
  ['tech', 'Tech & Writing'],
  ['parallels', "Parallels & Isra'iliyyat"],
  ['social', 'Social & Gender Norms'],
  ['myths', 'Myths, Poetry & Art'],
  ['food', 'Food & Agriculture'],
  ['economic', 'Economic Tensions'],
] as const;

function argument(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(`--${name}`);
  if (index >= 0) return argv[index + 1];
  return argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
}

/**
 * Per-narrator facts CTEs. `scoped` restricts to `$1::text[]` narrator ids (diagnosis mode); otherwise every live
 * narrator. Public gate mirrors timeline.ts: a window needs a published bio with a reviewed live citation and a
 * death year (lexicon dates are review-only); residences/affiliations/snapshots need review_state + a reviewed citation.
 * `pub_*` = what the public page computes today; `pot_*` = the window if the review-only lexicon dates were usable.
 */
function factsSql(scoped: boolean): string {
  const narratorFilter = scoped ? `and n.id = any($1::text[])` : '';
  const linkFilter = scoped ? `and l.narrator_id = any($1::text[])` : '';
  const idJoin = scoped ? `and x.narrator_id = any($1::text[])` : '';
  const layerColumns = (suffix: 'pub' | 'pot') => `
      coalesce(r_${suffix}.political, false) as political_${suffix},
      (coalesce(res.ok, false) or coalesce(aff.ok, false) or coalesce(sj.any_${suffix}, false) or coalesce(r_${suffix}.demographic, false)) as places_${suffix},
      coalesce(r_${suffix}.tech, false) as tech_${suffix},
      false as parallels_${suffix},
      (coalesce(r_${suffix}.social, false) or coalesce(sj.social_${suffix}, false)) as social_${suffix},
      coalesce(r_${suffix}.myths, false) as myths_${suffix},
      (coalesce(r_${suffix}.food, false) or coalesce(sj.material_${suffix}, false)) as food_${suffix},
      coalesce(r_${suffix}.economic, false) as economic_${suffix}`;
  return `
  pub as (
    select l.narrator_id, array_agg(distinct t.code::text) as traditions, count(*)::int as public_mentions
    from public_chain_links l
    join hadiths h on h.id = l.hadith_id
    join traditions t on t.id = h.tradition_id
    where l.narrator_id is not null ${linkFilter}
    group by l.narrator_id
  ),
  base as (
    select n.id, coalesce(n.name_en, n.name) as name, (pub.narrator_id is not null) as is_public,
           coalesce(pub.traditions, '{}'::text[]) as traditions, coalesce(pub.public_mentions, 0) as public_mentions,
           (b.narrator_id is not null) as has_bio, b.status::text as bio_status, (bc.id is not null) as bio_cited,
           nullif(b.death_year_hijri, 0) as bio_death,
           case when (b.status = 'published' or exists (select 1 from narrator_field_reviews fr where fr.narrator_id = n.id and fr.field = 'dates' and fr.retired_at is null))
                and bc.id is not null then nullif(b.death_year_hijri, 0) end as pub_death,
           nullif(p.birth_year_hijri, 0) as lex_birth, nullif(p.death_year_hijri, 0) as lex_death,
           (select e.year_hijri from narrator_lifespan_estimates e where e.narrator_id = n.id and e.bound = 'start' and e.retired_at is null and e.review_state in ${REVIEWED}) as est_start,
           (select e.year_hijri from narrator_lifespan_estimates e where e.narrator_id = n.id and e.bound = 'end' and e.retired_at is null and e.review_state in ${REVIEWED}) as est_end,
           (nullif(trim(coalesce(p.birth_place, '')), '') is not null or nullif(trim(coalesce(p.death_place, '')), '') is not null) as lex_place,
           (nullif(trim(coalesce(b.geographic_region, p.geographic_region, '')), '') is not null) as region_text
    from narrators n
    left join pub on pub.narrator_id = n.id
    left join narrator_bios b on b.narrator_id = n.id and b.retired_at is null
    left join citations bc on bc.id = b.citation_id and bc.retired_at is null and bc.review_state in ${REVIEWED}
    left join narrator_lexicon_profiles p on p.narrator_id = n.id and p.retired_at is null
    where n.retired_at is null ${narratorFilter}
  ),
  dated as (
    select base.*,
           -- Widest window (2026-11-30), as timeline.ts WINDOW: cited death year and reviewed estimated bounds.
           least(pub_death, est_start, est_end) as pub_lo, greatest(pub_death, est_start, est_end) as pub_hi,
           least(pub_death, lex_death, lex_birth, est_start) as pot_lo, greatest(pub_death, lex_death, lex_birth, est_end) as pot_hi
    from base
  ),
  ev as (
    select pe.event_start as s, pe.event_end as e, tt.category as tc, lower(coalesce(pe.category::text, '')) as cat
    from published_historical_events pe
    left join historical_events he on he.id = pe.id and he.retired_at is null
    left join timeline_tracks tt on tt.id = he.track_id and tt.retired_at is null
  ),
  evf as (
    select s, e,
      case when tc is not null then tc in ('political','world_event','legal_theological','intellectual_movement')
           else (cat = '' or cat like '%politic%' or cat like '%battle%' or cat like '%fitna%' or cat like '%caliph%' or cat like '%world%') end as political,
      case when tc is not null then tc = 'technological'
           else (cat like '%tech%' or cat like '%writing%' or cat like '%paper%' or cat like '%tadwin%') end as tech,
      coalesce(tc in ('demographic_shift','trade_pilgrimage'), false) as demographic,
      coalesce(tc = 'social_gender_norms', false) as social,
      coalesce(tc = 'myths_literature_art', false) as myths,
      coalesce(tc = 'food_agriculture_ecology', false) as food,
      coalesce(tc = 'economic_tensions', false) as economic
    from ev
  ),
  ranges as (
    select distinct lo, hi from (select pub_lo as lo, pub_hi as hi from dated union select pot_lo, pot_hi from dated) q where lo is not null
  ),
  rf as (
    select r.lo, r.hi, bool_or(evf.political) as political, bool_or(evf.tech) as tech, bool_or(evf.demographic) as demographic,
           bool_or(evf.social) as social, bool_or(evf.myths) as myths, bool_or(evf.food) as food, bool_or(evf.economic) as economic,
           count(*)::int as events
    from ranges r join evf on evf.e >= r.lo and evf.s <= r.hi
    group by r.lo, r.hi
  ),
  nls as (
    select x.narrator_id, x.location_id from (
      select narrator_id, location_id from narrator_residences where retired_at is null
      union
      select narrator_id, location_id from narrator_locations where retired_at is null
    ) x join locations l on l.id = x.location_id and l.retired_at is null
    where true ${idJoin}
  ),
  locs as (
    select nls.narrator_id, count(*)::int as n_loc, count(*) filter (where l.latitude is not null and l.longitude is not null)::int as n_coord
    from nls join locations l on l.id = nls.location_id group by nls.narrator_id
  ),
  ps_ok as (
    select ps.location_id, ps.year_min as ymin, ps.year_max as ymax,
      coalesce(case when jsonb_typeof(ps.social_norms) = 'object' then exists (
        select 1 from jsonb_each(ps.social_norms) kv where kv.value not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb)) end, false) as has_social,
      coalesce(case when jsonb_typeof(ps.material_culture) = 'object' then exists (
        select 1 from jsonb_each(ps.material_culture) kv where kv.value not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb)) end, false) as has_material
    from place_snapshots ps
    join locations l on l.id = ps.location_id and l.retired_at is null
    join citations c on c.id = ps.citation_id and c.retired_at is null and c.review_state in ${REVIEWED}
    where ps.retired_at is null and ps.review_state in ${REVIEWED}
  ),
  sj as (
    select d.id, true as snap_ever,
      coalesce(bool_or(true) filter (where d.pub_lo is not null and (ps.ymax is null or ps.ymax >= d.pub_lo) and (ps.ymin is null or ps.ymin <= d.pub_hi)), false) as any_pub,
      coalesce(bool_or(ps.has_social) filter (where d.pub_lo is not null and (ps.ymax is null or ps.ymax >= d.pub_lo) and (ps.ymin is null or ps.ymin <= d.pub_hi)), false) as social_pub,
      coalesce(bool_or(ps.has_material) filter (where d.pub_lo is not null and (ps.ymax is null or ps.ymax >= d.pub_lo) and (ps.ymin is null or ps.ymin <= d.pub_hi)), false) as material_pub,
      coalesce(bool_or(true) filter (where d.pot_lo is not null and (ps.ymax is null or ps.ymax >= d.pot_lo) and (ps.ymin is null or ps.ymin <= d.pot_hi)), false) as any_pot,
      coalesce(bool_or(ps.has_social) filter (where d.pot_lo is not null and (ps.ymax is null or ps.ymax >= d.pot_lo) and (ps.ymin is null or ps.ymin <= d.pot_hi)), false) as social_pot,
      coalesce(bool_or(ps.has_material) filter (where d.pot_lo is not null and (ps.ymax is null or ps.ymax >= d.pot_lo) and (ps.ymin is null or ps.ymin <= d.pot_hi)), false) as material_pot
    from dated d join nls on nls.narrator_id = d.id join ps_ok ps on ps.location_id = nls.location_id
    group by d.id
  ),
  res as (
    select nr.narrator_id,
           bool_or(nr.review_state in ${REVIEWED} and c.id is not null) as ok, true as any_row
    from narrator_residences nr
    join locations l on l.id = nr.location_id and l.retired_at is null
    left join citations c on c.id = nr.citation_id and c.retired_at is null and c.review_state in ${REVIEWED}
    where nr.retired_at is null ${scoped ? 'and nr.narrator_id = any($1::text[])' : ''}
    group by nr.narrator_id
  ),
  aff as (
    select na.narrator_id,
           bool_or(na.review_state in ${REVIEWED} and c.id is not null) as ok, true as any_row
    from narrator_affiliations na
    left join citations c on c.id = na.citation_id and c.retired_at is null and c.review_state in ${REVIEWED}
    where na.retired_at is null ${scoped ? 'and na.narrator_id = any($1::text[])' : ''}
    group by na.narrator_id
  ),
  nf as (
    select d.*,
      case when d.pub_death is not null then 'A. public window (published, cited bio with death year)'
           when d.has_bio and d.bio_status = 'published' and d.bio_cited then 'B. published+cited bio, but no death year'
           when d.has_bio and d.bio_death is not null then 'C. bio has a death year but is unpublished or uncited'
           when d.has_bio then 'D. bio without a death year (unpublished or uncited)'
           when d.lex_death is not null or d.lex_birth is not null then 'E. no bio; lexicon dates only (review-only)'
           else 'F. no dates anywhere' end as date_bucket,
      coalesce(lc.n_loc, 0) as n_loc, coalesce(lc.n_coord, 0) as n_coord,
      coalesce(res.ok, false) as res_ok, coalesce(res.any_row, false) as res_any,
      coalesce(aff.ok, false) as aff_ok, coalesce(aff.any_row, false) as aff_any,
      coalesce(sj.snap_ever, false) as snap_ever,
      coalesce(r_pub.events, 0) as events_pub, coalesce(r_pot.events, 0) as events_pot,
      ${layerColumns('pub')},
      ${layerColumns('pot')}
    from dated d
    left join locs lc on lc.narrator_id = d.id
    left join res on res.narrator_id = d.id
    left join aff on aff.narrator_id = d.id
    left join sj on sj.id = d.id
    left join rf r_pub on r_pub.lo = d.pub_lo and r_pub.hi = d.pub_hi
    left join rf r_pot on r_pot.lo = d.pot_lo and r_pot.hi = d.pot_hi
  )`;
}

function percent(part: number, whole: number): string {
  return whole === 0 ? '-' : `${((100 * part) / whole).toFixed(1)}%`;
}

function table(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const cell = (value: unknown) => String(value ?? '').replace(/\|/g, '/').replace(/\n/g, ' ');
  return [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ].join('\n');
}

const num = (value: unknown): number => Number(value ?? 0);

function centuryLabel(century: number | null): string {
  return century === null ? 'undated' : `${century}th c. AH (${(century - 1) * 100 + 1}-${century * 100})`;
}

async function inventory(run: (text: string, params?: unknown[]) => Promise<Row[]>): Promise<string> {
  const queries: Array<[string, string]> = [
    ['Published historical events (public view)', `select count(*)::int as n from published_historical_events`],
    ['Historical events, all live (incl. unpublished)', `select count(*)::int as n from historical_events where retired_at is null`],
    ['Timeline tracks', `select count(*)::int as n from timeline_tracks where retired_at is null`],
    ['Locations (live)', `select count(*)::int as n from locations where retired_at is null`],
    ['Locations with coordinates', `select count(*)::int as n from locations where retired_at is null and latitude is not null and longitude is not null`],
    ['Place snapshots (live)', `select count(*)::int as n from place_snapshots where retired_at is null`],
    ['Place snapshots, public-eligible (reviewed + reviewed citation)', `select count(*)::int as n from place_snapshots ps join citations c on c.id = ps.citation_id and c.retired_at is null and c.review_state in ${REVIEWED} where ps.retired_at is null and ps.review_state in ${REVIEWED}`],
    ['Distinct locations with a public-eligible snapshot', `select count(distinct ps.location_id)::int as n from place_snapshots ps join citations c on c.id = ps.citation_id and c.retired_at is null and c.review_state in ${REVIEWED} where ps.retired_at is null and ps.review_state in ${REVIEWED}`],
    ['Narrator residences (live)', `select count(*)::int as n from narrator_residences where retired_at is null`],
    ['Narrator residences, public-eligible', `select count(*)::int as n from narrator_residences nr join citations c on c.id = nr.citation_id and c.retired_at is null and c.review_state in ${REVIEWED} where nr.retired_at is null and nr.review_state in ${REVIEWED}`],
    ['Narrator affiliations (live)', `select count(*)::int as n from narrator_affiliations where retired_at is null`],
    ['Narrator affiliations, public-eligible', `select count(*)::int as n from narrator_affiliations na join citations c on c.id = na.citation_id and c.retired_at is null and c.review_state in ${REVIEWED} where na.retired_at is null and na.review_state in ${REVIEWED}`],
    ['narrator_locations links (live)', `select count(*)::int as n from narrator_locations where retired_at is null`],
    ['External-tradition parallels (live)', `select count(*)::int as n from external_tradition_parallels where retired_at is null`],
    ['External-tradition parallels, public-eligible', `select count(*)::int as n from external_tradition_parallels ep join citations c on c.id = ep.citation_id and c.retired_at is null and c.review_state in ${REVIEWED} where ep.retired_at is null and ep.review_state in ${REVIEWED}`],
    ['Public hadiths', `select count(*)::int as n from public_hadiths`],
    ['Public hadiths with a public-eligible parallel (chain-page Parallels layer)', `select count(distinct ep.hadith_id)::int as n from external_tradition_parallels ep join public_hadiths h on h.id = ep.hadith_id join citations c on c.id = ep.citation_id and c.retired_at is null and c.review_state in ${REVIEWED} where ep.retired_at is null and ep.review_state in ${REVIEWED}`],
  ];
  const rows: Array<[string, number]> = [];
  for (const [label, text] of queries) rows.push([label, num((await run(text))[0]?.n)]);
  const byTrack = await run(`
    select coalesce(tt.category, '(no track: category text rule)') as category, count(*)::int as n
    from published_historical_events pe
    left join historical_events he on he.id = pe.id and he.retired_at is null
    left join timeline_tracks tt on tt.id = he.track_id and tt.retired_at is null
    group by 1 order by 2 desc`);
  const bySnapshot = await run(`
    select count(*) filter (where social_norms is not null and jsonb_typeof(social_norms) = 'object' and social_norms <> '{}'::jsonb)::int as social,
           count(*) filter (where material_culture is not null and jsonb_typeof(material_culture) = 'object' and material_culture <> '{}'::jsonb)::int as material
    from place_snapshots where retired_at is null`);
  return [
    table(['Content', 'Rows'], rows),
    '',
    'Published events by track category:',
    '',
    table(['Track category', 'Events'], byTrack.map((row) => [String(row.category), num(row.n)])),
    '',
    `Snapshots carrying social_norms: ${num(bySnapshot[0]?.social)}; carrying material_culture: ${num(bySnapshot[0]?.material)} (all live, any review state).`,
  ].join('\n');
}

/** Where each content table loses rows on the way to the public page: counts per publish-gate condition. */
async function gateFunnel(run: (text: string, params?: unknown[]) => Promise<Row[]>): Promise<string> {
  const out: string[] = [];
  const events = (await run(`
    select count(*)::int as live,
      count(*) filter (where start_year_hijri is not null)::int as dated,
      count(*) filter (where publication_ready)::int as ready,
      count(*) filter (where verification_status::text in ('human_verified','source_verified'))::int as verified_status,
      count(*) filter (where nullif(trim(coalesce(citation_source,'')),'') is not null)::int as has_source,
      count(*) filter (where nullif(trim(coalesce(citation_locator,'')),'') is not null or nullif(trim(coalesce(citation_url,'')),'') is not null)::int as has_locator,
      count(*) filter (where citation_id is not null)::int as has_citation_id,
      count(*) filter (where citation_id is not null and exists (select 1 from citations c where c.id = e.citation_id and c.retired_at is null and c.review_state in ${REVIEWED}))::int as citation_reviewed
    from historical_events e where retired_at is null`))[0] ?? {};
  out.push('Historical events, cumulative publish-gate funnel (published_historical_events view):', '');
  out.push(table(['Condition', 'Events'], [
    ['live', num(events.live)], ['has start year', num(events.dated)], ['publication_ready = true', num(events.ready)],
    ['verification_status human_/source_verified', num(events.verified_status)], ['citation_source set', num(events.has_source)],
    ['citation_locator or citation_url set', num(events.has_locator)], ['citation_id set', num(events.has_citation_id)],
    ['citation_id points at a reviewed live citation', num(events.citation_reviewed)],
  ]), '');
  const statuses = await run(`select verification_status::text as v, publication_ready as ready, count(*)::int as n from historical_events where retired_at is null group by 1, 2 order by 3 desc`);
  out.push(table(['verification_status', 'publication_ready', 'Events'], statuses.map((row) => [String(row.v), String(row.ready), num(row.n)])), '');
  const tracks = await run(`select coalesce(tt.category, '(no track)') as category, count(*)::int as n, min(he.start_year_hijri) as min_year, max(he.start_year_hijri) as max_year
    from historical_events he left join timeline_tracks tt on tt.id = he.track_id and tt.retired_at is null where he.retired_at is null group by 1 order by 2 desc`);
  out.push('Live events by track (all review states) - the content already harvested but not public:', '');
  out.push(table(['Track category', 'Events', 'First year', 'Last year'], tracks.map((row) => [String(row.category), num(row.n), String(row.min_year ?? ''), String(row.max_year ?? '')])), '');
  for (const [label, tableName] of [['place_snapshots', 'place_snapshots'], ['narrator_residences', 'narrator_residences'], ['narrator_affiliations', 'narrator_affiliations'], ['external_tradition_parallels', 'external_tradition_parallels']] as const) {
    const rows = await run(`select t.review_state::text as state, coalesce(c.review_state::text, case when c.id is null then 'citation missing/retired' end) as citation_state, count(*)::int as n
      from ${tableName} t left join citations c on c.id = t.citation_id and c.retired_at is null where t.retired_at is null group by 1, 2 order by 3 desc`);
    out.push(`${label}: review_state x citation state`, '');
    out.push(table(['Row review_state', 'Citation review_state', 'Rows'], rows.map((row) => [String(row.state), String(row.citation_state), num(row.n)])), '');
  }
  const bios = await run(`select coalesce(b.status::text, 'no bio') as status, (c.id is not null) as cited_reviewed, count(*) filter (where nullif(b.death_year_hijri,0) is not null)::int as with_death, count(*)::int as n
    from narrators n left join narrator_bios b on b.narrator_id = n.id and b.retired_at is null left join citations c on c.id = b.citation_id and c.retired_at is null and c.review_state in ${REVIEWED}
    where n.retired_at is null group by 1, 2 order by 4 desc`);
  out.push('narrator_bios: status x reviewed citation (all live narrators)', '');
  out.push(table(['Bio status', 'Reviewed citation', 'With death year', 'Narrators'], bios.map((row) => [String(row.status), String(row.cited_reviewed), num(row.with_death), num(row.n)])), '');
  return out.join('\n');
}

async function coverage(run: (text: string, params?: unknown[]) => Promise<Row[]>): Promise<string> {
  const layerCounts = LAYERS.flatMap(([key]) => [
    `count(*) filter (where ${key}_pub)::int as ${key}_pub`,
    `count(*) filter (where ${key}_pot)::int as ${key}_pot`,
  ]).join(', ');
  const text = `with ${factsSql(false)}
    select grp, count(*)::int as n,
           count(*) filter (where pub_lo is not null)::int as dated_pub, count(*) filter (where pot_lo is not null)::int as dated_pot,
           count(*) filter (where not (political_pub or places_pub or tech_pub or social_pub or myths_pub or food_pub or economic_pub))::int as all_empty_pub,
           ${layerCounts}
    from (
      select 'ALL PUBLIC' as grp, nf.* from nf where is_public
      union all select 'PUBLIC / ' || t, nf.* from nf cross join lateral unnest(nf.traditions) t where is_public
      union all select 'ALL LIVE NARRATORS', nf.* from nf
    ) q
    group by grp order by (grp = 'ALL LIVE NARRATORS'), (grp <> 'ALL PUBLIC'), grp`;
  const rows = await run(text);
  const header = ['Scope', 'Narrators', 'Window today', 'Window if lexicon dates usable', 'All layers empty today'];
  const sections: string[] = [];
  sections.push(table(header, rows.map((row) => [
    String(row.grp), num(row.n),
    `${num(row.dated_pub)} (${percent(num(row.dated_pub), num(row.n))})`,
    `${num(row.dated_pot)} (${percent(num(row.dated_pot), num(row.n))})`,
    `${num(row.all_empty_pub)} (${percent(num(row.all_empty_pub), num(row.n))})`,
  ])));
  sections.push('');
  sections.push('Non-empty layer coverage, "today" (public gate) / "potential" (if lexicon dates were usable). The narrator page never passes parallels (timeline.ts `parallels: []`), so that layer is 0 by construction there.');
  sections.push('');
  sections.push(table(['Scope', ...LAYERS.map(([, label]) => label)], rows.map((row) => [
    String(row.grp),
    ...LAYERS.map(([key]) => {
      const now = num(row[`${key}_pub`]);
      const potential = num(row[`${key}_pot`]);
      return `${now} (${percent(now, num(row.n))}) / ${percent(potential, num(row.n))}`;
    }),
  ])));
  return sections.join('\n');
}

async function rootCauses(run: (text: string, params?: unknown[]) => Promise<Row[]>, top: number): Promise<string> {
  const out: string[] = [];
  const dateBuckets = await run(`with ${factsSql(false)}
    select date_bucket, count(*)::int as n, count(*) filter (where pot_lo is not null)::int as with_lexicon_window,
           count(*) filter (where traditions @> array['ibadi'] or traditions @> array['zaydi'] or traditions @> array['imami'])::int as non_sunni
    from nf where is_public group by 1 order by 1`);
  const publicTotal = dateBuckets.reduce((sum, row) => sum + num(row.n), 0);
  out.push('### Root cause 1: no date window (public narrators)', '');
  out.push('The public window is only a published, reviewed-cited bio death year; every event/epoch/snapshot layer except residences/affiliations needs it.', '');
  out.push(table(['Bucket', 'Narrators', '%', 'Of which a lexicon window exists'], dateBuckets.map((row) => [
    String(row.date_bucket), num(row.n), percent(num(row.n), publicTotal), num(row.with_lexicon_window),
  ])), '');

  const placeBuckets = await run(`with ${factsSql(false)}
    select case when res_ok then '1. reviewed+cited residence (Places layer non-empty without dates)'
                when aff_ok then '2. reviewed+cited affiliation only'
                when res_any then '3. residence rows exist but not reviewed/cited (hidden)'
                when aff_any then '4. affiliation rows exist but not reviewed/cited (hidden)'
                when n_loc > 0 then '5. narrator_locations link only (feeds snapshots, shows nothing itself)'
                when lex_place then '6. lexicon birth/death place text only, no gazetteer link'
                when region_text then '7. region text only'
                else '8. no place information at all' end as bucket,
           count(*)::int as n,
           count(*) filter (where places_pub)::int as places_non_empty
    from nf where is_public group by 1 order by 1`);
  out.push('### Root cause 2: no places (public narrators)', '');
  out.push(table(['Bucket', 'Narrators', '%', 'Places layer non-empty today'], placeBuckets.map((row) => [
    String(row.bucket), num(row.n), percent(num(row.n), publicTotal), num(row.places_non_empty),
  ])), '');

  const linked = await run(`with ${factsSql(false)}
    select count(*) filter (where n_loc > 0)::int as linked,
           count(*) filter (where n_loc > 0 and n_coord = 0)::int as linked_no_coords,
           count(*) filter (where n_loc > 0 and n_coord > 0 and n_coord < n_loc)::int as linked_some_coords,
           count(*) filter (where n_loc > 0 and not snap_ever)::int as linked_no_snapshot_at_any_time,
           count(*) filter (where n_loc > 0 and snap_ever and pot_lo is not null)::int as linked_snapshot_ever_dated,
           count(*) filter (where n_loc > 0 and snap_ever and pot_lo is null)::int as linked_snapshot_ever_undated,
           count(*) filter (where n_loc > 0 and not places_pot and pot_lo is not null)::int as linked_dated_but_no_overlap,
           count(*) filter (where n_loc > 0 and pot_lo is null)::int as linked_undated
    from nf where is_public`);
  const link = linked[0] ?? {};
  out.push('### Root cause 3: linked places that give the page nothing (public narrators with a gazetteer link)', '');
  out.push(table(['Measure', 'Narrators'], [
    ['Linked to at least one live location', num(link.linked)],
    ['...and none of their locations has coordinates', num(link.linked_no_coords)],
    ['...and only some locations have coordinates', num(link.linked_some_coords)],
    ['...and none of their locations has ANY public-eligible snapshot', num(link.linked_no_snapshot_at_any_time)],
    ['...locations have snapshots but narrator has no date, so none can match', num(link.linked_snapshot_ever_undated)],
    ['...linked, dated (lexicon) but Places layer still empty (period gap)', num(link.linked_dated_but_no_overlap)],
    ['...linked but no date at all', num(link.linked_undated)],
  ]), '');
  out.push('Note: the layers never read coordinates; a missing coordinate only affects maps and gazetteer quality, not layer emptiness.', '');

  const eventGap = await run(`with ${factsSql(false)}
    select count(*) filter (where pub_lo is not null)::int as dated_pub,
           count(*) filter (where pub_lo is not null and events_pub = 0)::int as dated_pub_no_events,
           count(*) filter (where pot_lo is not null)::int as dated_pot,
           count(*) filter (where pot_lo is not null and events_pot = 0)::int as dated_pot_no_events
    from nf where is_public`);
  const eg = eventGap[0] ?? {};
  out.push('### Root cause 4: window present but no published event in it (public narrators)', '');
  out.push(table(['Window', 'Narrators with window', 'Window contains no published event at all'], [
    ['today (published bio death year)', num(eg.dated_pub), num(eg.dated_pub_no_events)],
    ['potential (lexicon dates)', num(eg.dated_pot), num(eg.dated_pot_no_events)],
  ]), '');

  // Gap places: locations linked to public narrators, ranked by narrators whose potential window finds no snapshot there.
  const gapPlaces = await run(`with ${factsSql(false)}
    select l.id, l.name, l.modern_country, (l.latitude is not null) as has_coords,
           (select count(*)::int from ps_ok where ps_ok.location_id = l.id) as snapshots,
           count(distinct nf.id)::int as narrators,
           count(distinct nf.id) filter (where nf.pot_lo is null)::int as undated,
           count(distinct nf.id) filter (where nf.pot_lo is not null and not exists (
             select 1 from ps_ok where ps_ok.location_id = l.id and (ps_ok.ymax is null or ps_ok.ymax >= nf.pot_lo) and (ps_ok.ymin is null or ps_ok.ymin <= nf.pot_hi)))::int as no_snapshot_in_window
    from nf join nls on nls.narrator_id = nf.id join locations l on l.id = nls.location_id
    where nf.is_public
    group by l.id, l.name, l.modern_country, l.latitude
    order by (count(distinct nf.id) filter (where nf.pot_lo is not null and not exists (
             select 1 from ps_ok where ps_ok.location_id = l.id and (ps_ok.ymax is null or ps_ok.ymax >= nf.pot_lo) and (ps_ok.ymin is null or ps_ok.ymin <= nf.pot_hi)))) desc, count(distinct nf.id) desc
    limit ${top}`);
  out.push(`### Top ${top} gap places: gazetteer locations of public narrators with no snapshot in the narrator's (lexicon) window`, '');
  out.push(table(['Location', 'Id', 'Country', 'Coords', 'Snapshots (any time)', 'Narrators linked', 'Narrators with no snapshot in window', 'Undated narrators'], gapPlaces.map((row) => [
    String(row.name), String(row.id), String(row.modern_country ?? ''), row.has_coords ? 'yes' : 'NO',
    num(row.snapshots), num(row.narrators), num(row.no_snapshot_in_window), num(row.undated),
  ])), '');

  const unlinked = await run(`with ${factsSql(false)}
    select lower(trim(place)) as place, count(distinct nf.id)::int as narrators
    from nf
    join narrator_lexicon_profiles p on p.narrator_id = nf.id and p.retired_at is null
    cross join lateral (values (p.birth_place), (p.death_place)) v(place)
    where nf.is_public and nf.n_loc = 0 and not nf.res_ok and nullif(trim(coalesce(v.place, '')), '') is not null
    group by 1 order by 2 desc limit ${top}`);
  out.push(`### Top ${top} unlinked place strings (public narrators with no gazetteer link; lexicon birth/death place text)`, '');
  out.push(table(['Place text (lexicon)', 'Narrators'], unlinked.map((row) => [String(row.place), num(row.narrators)])), '');

  const regions = await run(`with ${factsSql(false)}
    select lower(trim(coalesce(b.geographic_region, p.geographic_region))) as region, count(*)::int as narrators
    from nf
    left join narrator_bios b on b.narrator_id = nf.id and b.retired_at is null
    left join narrator_lexicon_profiles p on p.narrator_id = nf.id and p.retired_at is null
    where nf.is_public and nf.n_loc = 0 and not nf.res_ok and nullif(trim(coalesce(b.geographic_region, p.geographic_region, '')), '') is not null
    group by 1 order by 2 desc limit ${top}`);
  out.push(`### Top ${top} region strings for public narrators with no gazetteer link or residence`, '');
  out.push(table(['Region text', 'Narrators'], regions.map((row) => [String(row.region), num(row.narrators)])), '');

  // Gap centuries.
  const centuries = await run(`with ${factsSql(false)}
    select case when pot_hi is null then null else ((pot_hi - 1) / 100 + 1) end as century,
           count(*)::int as n,
           count(*) filter (where pub_lo is not null)::int as dated_pub,
           ${LAYERS.filter(([key]) => key !== 'parallels').map(([key]) => `count(*) filter (where not ${key}_pot)::int as empty_${key}`).join(', ')}
    from nf where is_public group by 1 order by 1 nulls last`);
  const eventsByCentury = await run(`
    select ((pe.event_start - 1) / 100 + 1) as century,
           count(*)::int as events,
           count(*) filter (where tt.category in ('political','world_event','legal_theological','intellectual_movement') or (tt.category is null and (lower(coalesce(pe.category::text,'')) = '' or lower(pe.category::text) ~ 'politic|battle|fitna|caliph|world')))::int as political,
           count(*) filter (where tt.category = 'technological')::int as tech,
           count(*) filter (where tt.category in ('demographic_shift','trade_pilgrimage'))::int as demographic,
           count(*) filter (where tt.category = 'social_gender_norms')::int as social,
           count(*) filter (where tt.category = 'myths_literature_art')::int as myths,
           count(*) filter (where tt.category = 'food_agriculture_ecology')::int as food,
           count(*) filter (where tt.category = 'economic_tensions')::int as economic
    from published_historical_events pe
    left join historical_events he on he.id = pe.id and he.retired_at is null
    left join timeline_tracks tt on tt.id = he.track_id and tt.retired_at is null
    where pe.event_start > 0 group by 1 order by 1`);
  const eventMap = new Map(eventsByCentury.map((row) => [num(row.century), row]));
  const emptyKeys = LAYERS.filter(([key]) => key !== 'parallels').map(([key]) => key);
  out.push('### Gap centuries: public narrators (by lexicon-or-bio death/birth century) whose layer would be empty even with lexicon dates', '');
  out.push(table(['Century', 'Narrators', 'Dated today', ...emptyKeys.map((key) => `empty ${key}`), 'Published events that century (pol/tech/demo/social/myths/food/econ)'], centuries.map((row) => {
    const century = row.century === null ? null : num(row.century);
    const events = century === null ? undefined : eventMap.get(century);
    return [
      centuryLabel(century), num(row.n), num(row.dated_pub), ...emptyKeys.map((key) => num(row[`empty_${key}`])),
      events ? `${num(events.events)} (${num(events.political)}/${num(events.tech)}/${num(events.demographic)}/${num(events.social)}/${num(events.myths)}/${num(events.food)}/${num(events.economic)})` : '0',
    ];
  })), '');
  const ranked = [...centuries].filter((row) => row.century !== null).map((row) => ({
    century: num(row.century),
    gap: emptyKeys.reduce((sum, key) => sum + num(row[`empty_${key}`]), 0),
  })).sort((a, b) => b.gap - a.gap).slice(0, Math.min(top, 10));
  out.push('Ranked by total empty narrator-layer cells (summed over the 7 narrator-page layers):', '');
  out.push(table(['Century', 'Empty narrator-layer cells'], ranked.map((row) => [centuryLabel(row.century), row.gap])), '');

  // 25-year bins: where event content is thinnest relative to narrators.
  const bins = await run(`with ${factsSql(false)}
    select (pot_hi / 25) * 25 as bin_start, count(*)::int as narrators,
           count(*) filter (where not political_pot)::int as no_political,
           count(*) filter (where events_pot = 0)::int as no_events_at_all
    from nf where is_public and pot_hi is not null and pot_hi > 0
    group by 1 order by count(*) filter (where events_pot = 0) desc, 2 desc limit ${top}`);
  out.push(`### Top ${top} 25-year windows with narrators but no published event at all (ranked by narrators affected)`, '');
  out.push(table(['Window (AH)', 'Public narrators ending there', 'No political event', 'No event of any kind'], bins.map((row) => [
    `${num(row.bin_start)}-${num(row.bin_start) + 24}`, num(row.narrators), num(row.no_political), num(row.no_events_at_all),
  ])), '');
  return out.join('\n');
}

const REQUIRED_STOPWORDS = new Set(['ibn', 'bin', 'b', 'b.', 'al', 'abu', 'abi', 'bn']);

async function diagnoseNarrator(run: (text: string, params?: unknown[]) => Promise<Row[]>, query: string, limit: number): Promise<string> {
  const out: string[] = [];
  const exact = await run(`select id from narrators where id = $1 and retired_at is null`, [query]);
  let ids: string[];
  const tokens = query.split(/\s+/).map((token) => token.toLowerCase()).filter((token) => token && !REQUIRED_STOPWORDS.has(token));
  if (exact.length > 0) ids = [String(exact[0].id)];
  else {
    const params: unknown[] = [];
    const clauses = tokens.map((token) => {
      params.push(`%${token}%`);
      const slot = `$${params.length}`;
      return `(n.name ilike ${slot} or n.name_en ilike ${slot} or n.name_ar ilike ${slot} or n.name_en_folded ilike ${slot} or n.name_ar_normalized ilike ${slot})`;
    });
    const matches = await run(`
      select n.id, coalesce(n.name_en, n.name) as name, n.name_ar, n.authority::text as authority,
             (select count(*)::int from chain_mentions m where m.narrator_id = n.id and m.retired_at is null) as mentions,
             (select count(*)::int from public_chain_links l where l.narrator_id = n.id) as public_mentions
      from narrators n where n.retired_at is null and ${clauses.join(' and ') || 'false'}
      order by 6 desc, 5 desc limit 15`, params);
    out.push(`Name search "${query}" (tokens: ${tokens.join(', ')}) matched ${matches.length} narrator(s):`, '');
    out.push(table(['Id', 'Name', 'Arabic', 'Authority', 'Mentions', 'Public mentions'], matches.map((row) => [
      String(row.id), String(row.name), String(row.name_ar ?? ''), String(row.authority), num(row.mentions), num(row.public_mentions),
    ])), '');
    ids = matches.slice(0, limit).map((row) => String(row.id));
  }
  for (const id of ids) out.push(await diagnoseOne(run, id));
  if (ids.length === 0) out.push('No narrator matched.');
  return out.join('\n');
}

async function diagnoseOne(run: (text: string, params?: unknown[]) => Promise<Row[]>, id: string): Promise<string> {
  const out: string[] = [`## Narrator diagnosis: ${id}`, ''];
  const facts = (await run(`with ${factsSql(true)} select * from nf`, [[id]]))[0];
  if (!facts) return `${out.join('\n')}\nNarrator not found or retired.`;
  out.push(`Name: ${String(facts.name)} | public: ${facts.is_public ? 'yes' : 'NO (never verified in a public chain)'} | traditions in public chains: ${(facts.traditions as string[]).join(', ') || '-'} | public mentions: ${num(facts.public_mentions)}`, '');

  const profile = (await run(`
    select b.status::text as status, b.death_year_hijri as bio_death, b.tabaqah_class::text as tabaqah, b.geographic_region, b.citation_id,
           (select c.review_state::text from citations c where c.id = b.citation_id and c.retired_at is null) as citation_state,
           p.birth_year_hijri, p.death_year_hijri, p.birth_place, p.death_place, p.lexicon_grade_label, p.geographic_region as lex_region,
           p.review_state::text as lexicon_review_state, left(p.bio, 240) as lexicon_bio
    from narrators n
    left join narrator_bios b on b.narrator_id = n.id and b.retired_at is null
    left join narrator_lexicon_profiles p on p.narrator_id = n.id and p.retired_at is null
    where n.id = $1`, [id]))[0] ?? {};
  out.push('### Dates', '');
  out.push(table(['Source', 'Value', 'Public page uses it?'], [
    ['narrator_bios', profile.status ? `status=${profile.status}, death=${profile.bio_death ?? 'null'}, tabaqah=${profile.tabaqah ?? 'null'}, region=${profile.geographic_region ?? 'null'}, citation=${profile.citation_id ?? 'none'} (${profile.citation_state ?? 'n/a'})` : 'no bio row', facts.pub_death ? 'yes: public window' : 'NO (needs status=published + reviewed live citation + death year)'],
    ['narrator_lexicon_profiles', profile.lexicon_review_state ? `birth=${profile.birth_year_hijri ?? 'null'}, death=${profile.death_year_hijri ?? 'null'}, grade=${profile.lexicon_grade_label ?? 'null'}, birth_place=${profile.birth_place ?? 'null'}, death_place=${profile.death_place ?? 'null'}, region=${profile.lex_region ?? 'null'} (${profile.lexicon_review_state})` : 'no lexicon row', 'NO, review-only audience'],
    ['Public window', facts.pub_lo === null ? 'none' : `${facts.pub_lo}-${facts.pub_hi} AH`, ''],
    ['Window if lexicon dates were usable', facts.pot_lo === null ? 'none' : `${facts.pot_lo}-${facts.pot_hi} AH`, ''],
    ['Date bucket', String(facts.date_bucket), ''],
  ]), '');
  if (profile.lexicon_bio) out.push(`Lexicon bio excerpt: ${String(profile.lexicon_bio).replace(/\s+/g, ' ')}`, '');

  const stay = await run(`select p.source_fields from narrator_lexicon_profiles p where p.narrator_id = $1 and p.retired_at is null`, [id]);
  const sourceFields = stay[0]?.source_fields as Record<string, unknown> | null | undefined;
  if (sourceFields && typeof sourceFields === 'object') {
    const interesting = Object.entries(sourceFields).filter(([key, value]) => /place|stay|resid|location|region|tribe|nisba|family/i.test(key) && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0));
    if (interesting.length > 0) {
      out.push('Lexicon source_fields that could seed places (verbatim, not yet used by the page):', '');
      out.push(table(['Field', 'Value'], interesting.map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)])), '');
    }
  }

  const locations = await run(`
    select l.id, l.name, l.modern_country, l.latitude is not null as coords, l.verification_status::text as verification,
           coalesce((select string_agg(distinct nl.relation::text, ',') from narrator_locations nl where nl.narrator_id = $1 and nl.location_id = l.id and nl.retired_at is null), '') as link_relations,
           coalesce((select string_agg(distinct nr.role || ':' || nr.review_state::text || ':' || coalesce(nr.year_min::text, '?') || '-' || coalesce(nr.year_max::text, '?'), '; ') from narrator_residences nr where nr.narrator_id = $1 and nr.location_id = l.id and nr.retired_at is null), '') as residences,
           (select count(*)::int from place_snapshots ps where ps.location_id = l.id and ps.retired_at is null) as snapshots_all,
           (select count(*)::int from place_snapshots ps join citations c on c.id = ps.citation_id and c.retired_at is null and c.review_state in ${REVIEWED} where ps.location_id = l.id and ps.retired_at is null and ps.review_state in ${REVIEWED}) as snapshots_public
    from locations l
    where l.retired_at is null and (l.id in (select location_id from narrator_locations where narrator_id = $1 and retired_at is null)
                                    or l.id in (select location_id from narrator_residences where narrator_id = $1 and retired_at is null))
    order by l.name`, [id]);
  out.push('### Places', '');
  if (locations.length === 0) out.push('No narrator_locations link and no narrator_residences row: the Places layer cannot draw on any location, and no snapshot can ever attach.', '');
  else out.push(table(['Location', 'Id', 'Country', 'Coords', 'Verification', 'narrator_locations', 'Residences (role:state:years)', 'Snapshots all/public-eligible'], locations.map((row) => [
    String(row.name), String(row.id), String(row.modern_country ?? ''), row.coords ? 'yes' : 'NO', String(row.verification), String(row.link_relations), String(row.residences),
    `${num(row.snapshots_all)}/${num(row.snapshots_public)}`,
  ])), '');

  const snapshots = await run(`
    select ps.id, l.name as location, ps.year_min, ps.year_max, ps.review_state::text as state, (c.id is not null) as cited_reviewed,
           (ps.social_norms is not null and jsonb_typeof(ps.social_norms) = 'object' and ps.social_norms <> '{}'::jsonb) as social,
           (ps.material_culture is not null and jsonb_typeof(ps.material_culture) = 'object' and ps.material_culture <> '{}'::jsonb) as material
    from place_snapshots ps
    join locations l on l.id = ps.location_id and l.retired_at is null
    left join citations c on c.id = ps.citation_id and c.retired_at is null and c.review_state in ${REVIEWED}
    where ps.retired_at is null
      and (ps.location_id in (select location_id from narrator_locations where narrator_id = $1 and retired_at is null)
           or ps.location_id in (select location_id from narrator_residences where narrator_id = $1 and retired_at is null))
    order by ps.year_min nulls first limit 40`, [id]);
  if (snapshots.length > 0) {
    out.push('Snapshots at those locations, and why each does or does not reach the page:', '');
    out.push(table(['Location', 'Years', 'Review state', 'Reviewed citation', 'Social', 'Material', 'Overlaps public window', 'Overlaps lexicon window'], snapshots.map((row) => {
      const overlaps = (lo: unknown, hi: unknown) => lo === null || lo === undefined ? 'no window'
        : (row.year_max === null || num(row.year_max) >= num(lo)) && (row.year_min === null || num(row.year_min) <= num(hi)) ? 'yes' : 'no';
      return [String(row.location), `${row.year_min ?? '?'}-${row.year_max ?? '?'}`, String(row.state), row.cited_reviewed ? 'yes' : 'NO', row.social ? 'yes' : '', row.material ? 'yes' : '',
        overlaps(facts.pub_lo, facts.pub_hi), overlaps(facts.pot_lo, facts.pot_hi)];
    })), '');
  }

  const affiliations = await run(`
    select na.kind, na.label, na.review_state::text as state, (c.id is not null) as cited_reviewed
    from narrator_affiliations na left join citations c on c.id = na.citation_id and c.retired_at is null and c.review_state in ${REVIEWED}
    where na.narrator_id = $1 and na.retired_at is null`, [id]);
  out.push('### Affiliations', '');
  out.push(affiliations.length === 0 ? 'None recorded.' : table(['Kind', 'Label', 'Review state', 'Reviewed citation'], affiliations.map((row) => [String(row.kind), String(row.label), String(row.state), row.cited_reviewed ? 'yes' : 'NO'])), '');

  for (const [label, lo, hi] of [['public window', facts.pub_lo, facts.pub_hi], ['lexicon window', facts.pot_lo, facts.pot_hi]] as const) {
    if (lo === null || lo === undefined) { out.push(`### Published events in the ${label}`, '', 'No window, so no event can be selected.', ''); continue; }
    const events = await run(`
      select pe.event_start, pe.event_end, pe.title, coalesce(tt.category, '(none)') as track
      from published_historical_events pe
      left join historical_events he on he.id = pe.id and he.retired_at is null
      left join timeline_tracks tt on tt.id = he.track_id and tt.retired_at is null
      where pe.event_end >= $1 and pe.event_start <= $2 order by 1 limit 60`, [lo, hi]);
    const byTrack = new Map<string, number>();
    for (const event of events) byTrack.set(String(event.track), (byTrack.get(String(event.track)) ?? 0) + 1);
    out.push(`### Published events in the ${label} (${lo}-${hi} AH): ${events.length}`, '');
    out.push(events.length === 0 ? 'None.' : `By track: ${[...byTrack].map(([track, n]) => `${track} ${n}`).join(', ')}`, '');
    if (events.length > 0) out.push(table(['Years', 'Event', 'Track'], events.slice(0, 15).map((row) => [`${row.event_start}-${row.event_end}`, String(row.title), String(row.track)])), '');
    const unpublished = await run(`
      select count(*)::int as n from historical_events e
      where e.retired_at is null and e.start_year_hijri is not null and coalesce(e.end_year_hijri, e.start_year_hijri) >= $1 and e.start_year_hijri <= $2
        and e.id not in (select id from published_historical_events)`, [lo, hi]);
    out.push(`Live but unpublished events in the same window (blocked by the publish gate): ${num(unpublished[0]?.n)}`, '');
  }

  out.push('### Layer verdicts', '');
  const reasons: Record<string, string> = {
    political: facts.pub_lo === null ? 'no public window' : 'no published political/world/legal/intellectual event on the death year',
    places: !facts.res_ok && !facts.aff_ok ? (Number(facts.n_loc) > 0 ? 'linked locations have no public-eligible snapshot in the window; no reviewed residence or affiliation' : 'no location link, no reviewed residence or affiliation') : '',
    tech: facts.pub_lo === null ? 'no public window' : 'no technological event on the death year',
    parallels: 'narrator page passes no parallels (timeline.ts `parallels: []`); only chain/report pages feed this layer',
    social: facts.pub_lo === null ? 'no public window' : 'no social_gender_norms event and no snapshot with social_norms in the window',
    myths: facts.pub_lo === null ? 'no public window' : 'no myths_literature_art event (parallels never reach the narrator page)',
    food: facts.pub_lo === null ? 'no public window' : 'no food_agriculture_ecology event and no snapshot with material_culture in the window',
    economic: facts.pub_lo === null ? 'no public window' : 'no economic_tensions event on the death year',
  };
  out.push(table(['Layer', 'Non-empty today', 'Non-empty if lexicon dates usable', 'Why empty today'], LAYERS.map(([key, label]) => [
    label, facts[`${key}_pub`] ? 'yes' : 'no', facts[`${key}_pot`] ? 'yes' : 'no', facts[`${key}_pub`] ? '' : reasons[key],
  ])), '');
  return out.join('\n');
}

export async function main(argv: readonly string[]): Promise<number> {
  const target = resolveTargetDatabase(argv, { required: true });
  const top = Number(argument(argv, 'top') ?? 25);
  const limit = Number(argument(argv, 'limit') ?? 3);
  const narrator = argument(argv, 'narrator');
  const client = postgres(target.url, connectionOptions(target.url, 2));
  const run = (text: string, params: unknown[] = []): Promise<Row[]> =>
    client.begin('read only', async (tx) => {
      await tx.unsafe(`set local statement_timeout = '300s'`);
      return (await tx.unsafe(text, params as never[])) as unknown as Row[];
    });
  try {
    const stamp = new Date().toISOString();
    if (narrator) {
      console.log(`# Narrator context-layer diagnosis (${target.name}, ${stamp})\n`);
      console.log(await diagnoseNarrator(run, narrator, limit));
      return 0;
    }
    console.log(`# Context-layer coverage audit (${target.name}, ${stamp})\n`);
    console.log('Read-only. "today" mirrors the public branch of getNarratorTimeline; "potential" assumes the review-only lexicon dates were usable.\n');
    console.log('## Content inventory\n');
    console.log(await inventory(run), '\n');
    console.log('## Publish-gate funnel\n');
    console.log(await gateFunnel(run), '\n');
    console.log('## Coverage by layer\n');
    console.log(await coverage(run), '\n');
    console.log('## Root causes and gaps\n');
    console.log(await rootCauses(run, top));
    return 0;
  } finally {
    await client.end({ timeout: 5 });
  }
}

if (/audit-context-layers\.ts$/.test(process.argv[1] ?? '')) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
