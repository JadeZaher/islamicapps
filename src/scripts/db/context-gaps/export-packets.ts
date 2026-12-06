/**
 * Exports gap-fill work packets (read-only): one packet per person (records sharing a cross-authority normalised name
 * are grouped as duplicate candidates, never merged), plus de-duplicated base topics (place x century, century x track)
 * so shared context is researched once. Batches them into agent tasks. See src/scripts/db/context-gaps/AGENTS.md §Packets.
 *
 * Usage: npx tsx src/scripts/db/context-gaps/export-packets.ts --database production --confirm-production
 *          [--out datasets/hadith-data/context-gaps/packets] [--batch 40]
 *        npx tsx src/scripts/db/context-gaps/export-packets.ts --database production --confirm-production --reports
 *          (report-context lane only: report-packets.jsonl, report-tasks.jsonl and the priority spec; the live narrator/topic files are not touched)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { connectionOptions } from '../../../db/connection-options';
import { resolveTargetDatabase } from '../../../db/target-database';
import { NARRATOR_SCOPE_SQL } from './count-narrators';
import { MOTIF_SLUGS } from '../../../db/queries/motif-vocabulary';
import { REPO_ROOT } from './sources';

type Row = Record<string, unknown>;

const TRACKS = ['political', 'world_event', 'technological', 'intellectual_movement', 'demographic_shift', 'legal_theological', 'trade_pilgrimage', 'social_gender_norms', 'myths_literature_art', 'food_agriculture_ecology', 'economic_tensions'];
/** Lexicon place spellings the gazetteer names differently. */
const PLACE_ALIASES: Record<string, string> = {
  sana: 'sanaa', nisapur: 'nishapur', naysabur: 'nishapur', asbahan: 'isfahan', isbahan: 'isfahan', bulkh: 'balkh',
  samarqand: 'samarkand', marv: 'marw', merv: 'marw', tirmidh: 'termez', rayy: 'ray', bagdad: 'baghdad',
  medinah: 'medina', madinah: 'medina', madina: 'medina', 'madīna': 'medina', mecca: 'makkah', makka: 'makkah', syria: 'sham',
  'ta\'if': 'taif', egypt: 'egypt', misr: 'egypt', basrah: 'basra', 'baṣra': 'basra', kufah: 'kufa', 'kūfa': 'kufa',
};
const NON_PLACES = new Set(['', 'na', 'n/a', 'null', 'unknown', 'est', 'approx']);

/** Lower-case, strip diacritics, apostrophes and a leading "al-". */
export function foldPlace(text: string): string {
  return text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[ʿʾ'`’]/g, '').replace(/\b(est|approx)\.?,?/g, '')
    .replace(/^\s*al[- ]/, '').replace(/\(.*\)/, '').replace(/\s+/g, ' ').trim();
}

/** Splits a lexicon place field ("Medina/Kufa", "Damascus, Syria") into folded place keys. */
export function placeTokens(text: unknown): string[] {
  if (typeof text !== 'string') return [];
  const parts = text.split(/[\/;]|,(?=\s*[a-z])/i).map(foldPlace).map((part) => PLACE_ALIASES[part] ?? part).filter((part) => !NON_PLACES.has(part) && part.length > 1);
  return [...new Set(parts)];
}

export function centuryOf(year: number | null): number | null {
  if (year === null || !Number.isFinite(year) || year === 0) return null;
  return year > 0 ? Math.ceil(year / 100) : 0;
}

function argument(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : undefined;
}

/** Pilot report and the subject selector of the first sweep (owner request 2026-12-06). */
export const REPORT_PILOT_ID = 'hadith:k6:3312';
/** Normalised Arabic: Bani/Banu Isra'il in any case ending, alef-hamza folded. */
export const BANU_ISRAIL_SQL = `h.text_ar_normalized ~ 'بن[يوى] ا?سرا?ئيل'`;
export const REPORT_FIELDS = ['parallels', 'motifs'] as const;

/** Report-context packets (read-only): public reports about Banu Isra'il, the pilot first. Does not touch the live drive's packets or ledgers. */
async function exportReportPackets(db: postgres.Sql, outDir: string): Promise<void> {
  const rows = await db.begin('read only', async (tx) => {
    await tx`set local statement_timeout = '120s'`;
    return tx.unsafe(`select h.id, h.text_ar, h.hadith_no, col.name as collection, t.code::text as tradition,
        (select coalesce(json_agg(json_build_object('slug', mt.id, 'state', hm.review_state::text)), '[]') from hadith_motif_tags hm join motif_tags mt on mt.id = hm.motif_tag_id where hm.hadith_id = h.id and hm.retired_at is null) as motifs,
        (select coalesce(json_agg(json_build_object('id', ep.id, 'tradition_source', ep.tradition_source, 'source_work', ep.source_work, 'state', ep.review_state::text)), '[]') from external_tradition_parallels ep where ep.hadith_id = h.id and ep.retired_at is null) as parallels
      from public_hadiths h join collections col on col.id = h.collection_id join traditions t on t.id = h.tradition_id
      where ${BANU_ISRAIL_SQL} or h.id = '${REPORT_PILOT_ID}'
      order by (h.id = '${REPORT_PILOT_ID}') desc, t.code::text, col.name, h.collection_sort_key, h.id`);
  });
  const packets = rows.map((row) => ({
    packet_id: `report:${row.id}`, hadith_id: row.id, tradition: row.tradition, collection: row.collection, hadith_no: row.hadith_no, text_ar: row.text_ar,
    fields: REPORT_FIELDS, motif_vocabulary: MOTIF_SLUGS, existing: { motifs: row.motifs, parallels: row.parallels },
  }));
  const tasks = packets.map((packet) => ({ task_id: packet.packet_id, kind: 'report', hadith_id: packet.hadith_id, fields: [...REPORT_FIELDS] }));
  mkdirSync(outDir, { recursive: true });
  const jsonl = (items: unknown[]) => items.map((item) => JSON.stringify(item)).join('\n') + '\n';
  writeFileSync(join(outDir, 'report-packets.jsonl'), jsonl(packets));
  writeFileSync(join(outDir, 'report-tasks.jsonl'), jsonl(tasks));
  const byTradition: Record<string, number> = {};
  for (const packet of packets) byTradition[String(packet.tradition)] = (byTradition[String(packet.tradition)] ?? 0) + 1;
  const spec = {
    spec: 'report-context-priority', version: 1, generated_at: new Date().toISOString(),
    note: 'Order for the report-context lane (BRIEF-worker.md §Report context). Not a drive ledger: nothing here is scheduled until a run takes these tasks.',
    fields: [...REPORT_FIELDS],
    tiers: [
      { tier: 0, name: 'pilot', task_ids: [`report:${REPORT_PILOT_ID}`], why: 'Sahih al-Bukhari 3455: prophets governing Banu Israil, finality of prophethood, caliphs, baya' },
      { tier: 1, name: 'banu-israil-reports', selector: 'public reports whose normalised Arabic names Banu Israil (بني/بنو/بنى إسرائيل)', count: packets.length, by_tradition: byTradition,
        order: 'tradition, collection, source order', packets: 'datasets/hadith-data/context-gaps/packets/report-packets.jsonl', tasks: 'datasets/hadith-data/context-gaps/packets/report-tasks.jsonl' },
    ],
    sources: { external_texts: ['sefaria.org (JPS 1917 / Tanach, per-version licence in the capture manifest)'], islamic_texts: ['OpenITI Tabari Tarikh', "Tanzil Quran"] },
  };
  const specPath = join(REPO_ROOT, 'reviews/ai/context-gaps/runs/report-context-priority.json');
  mkdirSync(join(REPO_ROOT, 'reviews/ai/context-gaps/runs'), { recursive: true });
  writeFileSync(specPath, `${JSON.stringify(spec, null, 1)}
`);
  console.log(JSON.stringify({ report_packets: packets.length, by_tradition: byTradition, spec: 'reviews/ai/context-gaps/runs/report-context-priority.json' }, null, 1));
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const outDir = join(REPO_ROOT, argument(argv, 'out') ?? 'datasets/hadith-data/context-gaps/packets');
  const batchSize = Number(argument(argv, 'batch') ?? 40);
  const target = resolveTargetDatabase(argv, { required: true });
  const db = postgres(target.url, { ...connectionOptions(target.url, 1), onnotice: () => {} });
  try {
    if (argv.includes('--reports')) { await exportReportPackets(db, outDir); return; }
    const data = await db.begin('read only', async (tx) => {
      await tx`set local statement_timeout = '300s'`;
      const narrators = await tx.unsafe(`with ${NARRATOR_SCOPE_SQL},
        mentions as (select l.narrator_id, count(*)::int as n, array_agg(distinct t.code::text) as traditions
          from public_chain_links l join hadiths h on h.id = l.hadith_id join traditions t on t.id = h.tradition_id
          where l.narrator_id is not null group by l.narrator_id)
        select s.id, s.authority, s.name_ar, s.name_en, s.norm_ar, s.is_public, coalesce(m.n, 0) as public_mentions, coalesce(m.traditions, '{}') as traditions,
               b.death_year_hijri as bio_death, b.birth_year_hijri as bio_birth, b.status::text as bio_status, b.citation_id as bio_citation,
               p.birth_year_hijri as lex_birth, p.death_year_hijri as lex_death, p.birth_place as lex_birth_place, p.death_place as lex_death_place,
               coalesce(b.geographic_region, p.geographic_region) as region, p.lexicon_grade_label as lex_generation,
               p.source_fields->'places_of_stay' as places_of_stay,
               (select coalesce(json_agg(json_build_object('location_id', r.location_id, 'role', r.role, 'state', r.review_state)), '[]') from narrator_residences r where r.narrator_id = s.id and r.retired_at is null) as residences,
               (select coalesce(json_agg(json_build_object('location_id', nl.location_id, 'relation', nl.relation)), '[]') from narrator_locations nl where nl.narrator_id = s.id and nl.retired_at is null) as links,
               (select count(*)::int from narrator_affiliations a where a.narrator_id = s.id and a.retired_at is null) as affiliations,
               (select count(*)::int from narrator_lifespan_estimates e where e.narrator_id = s.id and e.retired_at is null) as lifespan_estimates,
               (select count(*)::int from narrator_teachers nt where nt.student_id = s.id or nt.teacher_id = s.id) as teacher_links,
               (select string_agg(external_id, ',') from entity_external_ids e where e.entity_kind = 'narrator' and e.entity_id = s.id and e.scheme = 'wikidata' and e.retired_at is null) as qid,
               (select coalesce(array_agg(field), '{}') from context_gap_outcomes o where o.subject_kind = 'narrator' and o.subject_id = s.id and o.retired_at is null) as outcome_fields
        from scope s
        left join mentions m on m.narrator_id = s.id
        left join narrator_bios b on b.narrator_id = s.id and b.retired_at is null
        left join narrator_lexicon_profiles p on p.narrator_id = s.id and p.retired_at is null
        where s.excluded is null`);
      const locations = await tx`select id, name, forms_ar from locations where retired_at is null`;
      const events = await tx`select e.location_id, tt.category, e.start_year_hijri as s, coalesce(e.end_year_hijri, e.start_year_hijri) as e
        from historical_events e left join timeline_tracks tt on tt.id = e.track_id where e.retired_at is null and e.start_year_hijri is not null`;
      const snapshots = await tx`select location_id, year_min, year_max from place_snapshots where retired_at is null`;
      return { narrators, locations, events, snapshots };
    });

    // Gazetteer lookup: folded English name, parenthesised alternates, Arabic forms.
    const gazetteer = new Map<string, { id: string; name: string }>();
    for (const location of data.locations) {
      const entry = { id: String(location.id), name: String(location.name) };
      const name = String(location.name);
      for (const key of [foldPlace(name), ...(/\(([^)]*)\)/.exec(name)?.[1].split(/,| /) ?? []).map(foldPlace), foldPlace(name.split(' (')[0]), ...((location.forms_ar as string[]) ?? [])]) {
        if (key && !gazetteer.has(key)) gazetteer.set(key, entry);
      }
    }
    gazetteer.set('sham', gazetteer.get(foldPlace('al-Sham (Bilad al-Sham, Greater Syria)'))!);
    gazetteer.set('egypt', gazetteer.get(foldPlace('Egypt (Misr)')) ?? gazetteer.get('egypt')!);

    // Person groups: cross-authority records with the same normalised Arabic name of >= 3 tokens (duplicate candidates).
    const groups = new Map<string, Row[]>();
    for (const row of data.narrators) {
      const norm = typeof row.norm_ar === 'string' ? row.norm_ar : null;
      const key = norm && norm.split(' ').length >= 3 ? `name:${norm}` : `id:${row.id}`;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    for (const [key, rows] of groups) {
      if (key.startsWith('name:') && new Set(rows.map((row) => row.authority)).size < 2) {
        groups.delete(key); // same-authority homonyms stay separate people
        for (const row of rows) groups.set(`id:${row.id}`, [row]);
      }
    }

    const topics = new Map<string, Row>();
    const addTopic = (key: string, topic: Row, packetId: string) => {
      const existing = topics.get(key) ?? { ...topic, key, packets: [] as string[] };
      (existing.packets as string[]).push(packetId);
      topics.set(key, existing);
    };
    const eventsIn = (century: number, locationId: string | null) => new Set(data.events
      .filter((event) => centuryOf(Number(event.s)) === century || centuryOf(Number(event.e)) === century)
      .filter((event) => locationId === null || event.location_id === locationId)
      .map((event) => String(event.category)));

    const packets: Row[] = [];
    for (const rows of groups.values()) {
      rows.sort((a, b) => Number(b.public_mentions) - Number(a.public_mentions));
      const primary = rows[0];
      const packetId = `pkt:${String(primary.id).replace(/^narrator:/, '')}`;
      const year = (key: string) => rows.map((row) => row[key]).find((value) => typeof value === 'number' && value !== 0) as number | undefined;
      const death = year('bio_death') ?? year('lex_death') ?? null;
      const birth = year('bio_birth') ?? year('lex_birth') ?? null;
      const century = centuryOf(death ?? birth);
      const placeTexts = [...new Set(rows.flatMap((row) => [...placeTokens(row.places_of_stay), ...placeTokens(row.lex_death_place), ...placeTokens(row.lex_birth_place), ...placeTokens(row.region)]))];
      const linked = rows.flatMap((row) => [...(row.residences as Row[]), ...(row.links as Row[])].map((item) => String(item.location_id)));
      const places = placeTexts.map((text) => ({ text, location_id: gazetteer.get(text)?.id ?? null }));
      const locationIds = [...new Set([...linked, ...places.map((place) => place.location_id).filter((id): id is string => id !== null)])];
      const citedDates = rows.some((row) => row.bio_citation && row.bio_death);
      const hasPlaces = rows.some((row) => (row.residences as Row[]).length > 0 || (row.links as Row[]).length > 0);
      const done = new Set(rows.flatMap((row) => row.outcome_fields as string[]));
      const gaps: Record<string, string> = {};
      // Widest window needs both bounds: a missing cited birth (or death) year is a lifespan gap to estimate (0034).
      const citedBirth = rows.some((row) => row.bio_citation && row.bio_birth);
      if (!(citedBirth && citedDates) && !rows.some((row) => Number(row.lifespan_estimates) >= 2)) gaps.lifespan = citedDates ? 'no cited birth year: estimate the start bound' : 'estimate bounds once a death year is cited (or from students/tabaqa)';
      if (!citedDates) gaps.dates = death ? `lexicon only (death ${death}${birth ? `, birth ${birth}` : ''}); needs a cited source` : 'no dates anywhere';
      if (!hasPlaces) gaps.residences = placeTexts.length ? `lexicon place text only: ${placeTexts.join(', ')}` : 'no place information';
      const unresolved = places.filter((place) => !place.location_id).map((place) => place.text);
      if (!hasPlaces) gaps.locations = unresolved.length ? `unresolved place text (create via \`location\` if cited): ${unresolved.join(', ')}` : places.length ? `no link yet; gazetteer has ${places.map((place) => `${place.text}=${place.location_id}`).join(', ')}` : 'no gazetteer link';
      if (rows.every((row) => Number(row.affiliations) === 0)) gaps.affiliations = 'none recorded (tribe/mawla/school from nisba or rijal)';
      if (rows.every((row) => Number(row.teacher_links) === 0)) gaps.teachers_students = 'no teacher/student links';
      if (rows.every((row) => !row.qid)) gaps.identity = 'no Wikidata QID (match rule: BRIEF-worker §Identity — name + death year ±2 AH + one discriminator)';
      for (const field of done) delete gaps[field];
      const topicKeys: string[] = [];
      if (century !== null) {
        for (const place of places.length ? places : [{ text: 'unknown', location_id: null }]) {
          if (place.text === 'unknown') continue;
          const key = `place:${place.location_id ?? `text:${place.text}`}:c${century}`;
          const present = eventsIn(century, place.location_id);
          const hasSnapshot = place.location_id !== null && data.snapshots.some((snap) => snap.location_id === place.location_id
            && (snap.year_max === null || Number(snap.year_max) >= (century - 1) * 100 + 1) && (snap.year_min === null || Number(snap.year_min) <= century * 100));
          addTopic(key, {
            kind: 'place_period', location_id: place.location_id, place_text: place.text, place_name: place.location_id ? gazetteer.get(place.text)?.name : null,
            century, year_min: (century - 1) * 100 + 1, year_max: century * 100, needs_gazetteer_location: place.location_id === null,
            missing_tracks: TRACKS.filter((track) => !present.has(track)), needs_snapshot: !hasSnapshot,
          }, packetId);
          topicKeys.push(key);
        }
        const centuryKey = `century:c${century}`;
        const presentAnywhere = eventsIn(century, null);
        addTopic(centuryKey, { kind: 'century_tracks', century, year_min: (century - 1) * 100 + 1, year_max: century * 100, missing_tracks: TRACKS.filter((track) => !presentAnywhere.has(track)) }, packetId);
        topicKeys.push(centuryKey);
      }
      packets.push({
        packet_id: packetId,
        is_public: rows.some((row) => row.is_public),
        public_mentions: rows.reduce((sum, row) => sum + Number(row.public_mentions), 0),
        records: rows.map((row) => ({ id: row.id, authority: row.authority, name_ar: row.name_ar, name_en: row.name_en, is_public: row.is_public, public_mentions: row.public_mentions, traditions: row.traditions })),
        duplicate_candidates: rows.length > 1,
        traditions: [...new Set(rows.flatMap((row) => row.traditions as string[]))],
        existing: { death, birth, bio_status: primary.bio_status ?? null, cited_dates: citedDates, generation: primary.lex_generation ?? null, places: placeTexts, location_ids: locationIds, region: primary.region ?? null },
        gaps,
        topics: topicKeys,
      });
    }
    packets.sort((a, b) => Number(b.is_public) - Number(a.is_public) || Number(b.public_mentions) - Number(a.public_mentions));
    const openPackets = packets.filter((packet) => Object.keys(packet.gaps as Row).length > 0);

    const tasks: Row[] = [];
    for (let index = 0; index < openPackets.length; index += batchSize) {
      const slice = openPackets.slice(index, index + batchSize);
      tasks.push({ task_id: `narrators-${String(tasks.length + 1).padStart(4, '0')}`, kind: 'narrators', public: slice.some((packet) => packet.is_public), packets: slice.map((packet) => packet.packet_id) });
    }
    const topicList = [...topics.values()].sort((a, b) => (b.packets as string[]).length - (a.packets as string[]).length);
    for (const topic of topicList) tasks.push({ task_id: `topic-${String(topic.key).replace(/[^a-z0-9]+/gi, '-')}`, kind: 'topic', topic: topic.key, narrators: (topic.packets as string[]).length });

    mkdirSync(outDir, { recursive: true });
    const jsonl = (rows: Row[]) => rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
    writeFileSync(join(outDir, 'narrators.jsonl'), jsonl(openPackets));
    writeFileSync(join(outDir, 'topics.jsonl'), jsonl(topicList));
    writeFileSync(join(outDir, 'tasks.jsonl'), jsonl(tasks));
    const gapCounts: Record<string, number> = {};
    for (const packet of openPackets) for (const field of Object.keys(packet.gaps as Row)) gapCounts[field] = (gapCounts[field] ?? 0) + 1;
    const stats = {
      generated_at: new Date().toISOString(), records: data.narrators.length, persons: packets.length, open_packets: openPackets.length,
      public_packets: openPackets.filter((packet) => packet.is_public).length, duplicate_groups: packets.filter((packet) => packet.duplicate_candidates).length,
      gap_counts: gapCounts, topics: topicList.length, place_period_topics: topicList.filter((topic) => topic.kind === 'place_period').length,
      topics_needing_gazetteer: topicList.filter((topic) => topic.needs_gazetteer_location).length,
      narrator_tasks: tasks.filter((task) => task.kind === 'narrators').length, public_narrator_tasks: tasks.filter((task) => task.kind === 'narrators' && task.public).length,
      topic_tasks: tasks.filter((task) => task.kind === 'topic').length, batch_size: batchSize,
    };
    writeFileSync(join(outDir, 'stats.json'), `${JSON.stringify(stats, null, 1)}\n`);
    console.log(JSON.stringify(stats, null, 1));
  } finally {
    await db.end({ timeout: 5 });
  }
}

if (process.argv[1] && /export-packets\.ts$/.test(process.argv[1])) void main();
