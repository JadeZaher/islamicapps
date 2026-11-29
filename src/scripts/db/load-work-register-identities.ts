/**
 * Targeted apply of the identities a work's own register names (`pg_export/work_register.json` `named_in_full`) from a
 * projection directory, for the reports whose id starts with `--prefix`. The full `db:load` is not used because it also
 * retires tables other loaders fill (citations); this writes only what the export adds, row for row as the export wrote it,
 * so a later full load changes nothing. See `datasets/hadith-data/pg_export/AGENTS.md` §Named in full.
 *
 *   npx tsx src/scripts/db/load-work-register-identities.ts --projection <dir>/canonical --prefix hadith:openiti:ibadi: --database production --confirm-production [--apply]
 *
 * Default is a dry run: the plan is computed and every statement runs inside a transaction that is rolled back.
 * Refuses unless the export ADDS candidates and fills mention identity: any candidate the export drops, any mention row
 * that gains a changed identity where one stood, or any decided mention aborts.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postgres from 'postgres';
import { DATA_WRITE_LOCK_KEY } from '../../db/advisory-locks';
import { resolveTargetDatabase } from '../../db/target-database';

type Row = Record<string, string>;

const ACTOR = 'system:load-work-register-identities';

/** RFC 4180 reader: quoted fields, doubled quotes, newlines inside quotes. An empty unquoted field is null. */
export function parseCsv(text: string, keep?: (cells: Array<string | null>, header: string[]) => boolean): { header: string[]; rows: Array<Record<string, string | null>> } {
  const records: Array<Array<string | null>> = [];
  let header: string[] | null = null;
  const finishRecord = () => {
    if (!header) header = record.map((cell) => cell ?? '');
    else if (record.length === header.length && (!keep || keep(record, header))) records.push(record);
    record = [];
  };
  let record: Array<string | null> = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;
  const endField = () => {
    record.push(field === '' && !wasQuoted ? null : field);
    field = '';
    wasQuoted = false;
  };
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { field += '"'; index += 1; } else quoted = false;
      } else field += char;
    } else if (char === '"') { quoted = true; wasQuoted = true; }
    else if (char === ',') endField();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      endField();
      finishRecord();
    } else field += char;
  }
  if (field !== '' || wasQuoted || record.length > 0) { endField(); finishRecord(); }
  const names = header ?? [];
  return { header: names, rows: records.map((cells) => Object.fromEntries(names.map((name, i) => [name, cells[i]]))) };
}

/** Rows of one projection CSV whose `column` starts with `prefix`, filtered while parsing so large files stay small in memory. */
function table(directory: string, name: string, column: string, prefix: string, also?: { column: string; values: string[] }) {
  const { rows } = parseCsv(readFileSync(resolve(directory, `${name}.csv`), 'utf8'), (cells, header) =>
    (cells[header.indexOf(column)] ?? '').startsWith(prefix) && (!also || also.values.includes(cells[header.indexOf(also.column)] ?? '')));
  return rows;
}

const DERIVED = ['link_kind', 'resolution', 'resolution_basis', 'narrator_id', 'confidence', 'extraction_method', 'identity_withheld_reason'] as const;

async function main() {
  const argv = process.argv.slice(2);
  const get = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
  const projection = get('projection');
  const prefix = get('prefix');
  if (!projection || !prefix) throw new Error('usage: --projection <canonical dir> --prefix <hadith id prefix> --database ... [--apply]');
  const apply = argv.includes('--apply');
  // `--only-bases a,b`: add just the candidates of those bases (inferred identity, owner rulings 2026-11-29); mentions are never touched.
  const onlyBases = get('only-bases')?.split(',').filter(Boolean);
  const target = resolveTargetDatabase(process.argv, { required: true });
  const sql = postgres(target.url, { max: 1, idle_timeout: 0, max_lifetime: null, prepare: false, onnotice: () => {}, connection: { application_name: ACTOR, statement_timeout: 300_000, lock_timeout: 10_000 } });
  try {
    const [{ locked }] = await sql<{ locked: boolean }[]>`select pg_try_advisory_lock(${String(DATA_WRITE_LOCK_KEY)}::bigint) as locked`;
    if (!locked) throw new Error('a load or migration holds the data-write lock; try again after it finishes');
    const [{ id: version }] = await sql<{ id: string }[]>`select id from dataset_versions where is_current`;

    const candidates = table(projection, 'chain_mention_candidates', 'hadith_id', prefix, onlyBases && { column: 'basis', values: onlyBases });
    const mentions = onlyBases ? [] : table(projection, 'chain_mentions', 'hadith_id', prefix);
    const prodCandidates = new Map((await sql<{ id: string }[]>`select id from chain_mention_candidates where retired_at is null and hadith_id like ${prefix + '%'}`).map((r) => [r.id, r]));
    const prodMentions = new Map((await sql<Row[]>`select id, link_kind::text, resolution::text, resolution_basis::text, narrator_id, confidence::text, extraction_method, identity_withheld_reason, decision_id
      from chain_mentions where retired_at is null and hadith_id like ${prefix + '%'}`).map((r) => [r.id, r]));

    const candidateIds = new Set(candidates.map((r) => r.id as string));
    const dropped = onlyBases ? [] : [...prodCandidates.keys()].filter((id) => !candidateIds.has(id));
    if (dropped.length > 0) throw new Error(`the export drops ${dropped.length} live candidates (e.g. ${dropped[0]}); this tool only adds`);
    const addedCandidates = candidates.filter((r) => !prodCandidates.has(r.id as string) && (!onlyBases || onlyBases.includes(r.basis as string)));

    const changedMentions: Array<Record<string, string | null>> = [];
    for (const mention of onlyBases ? [] : mentions) {
      const live = prodMentions.get(mention.id as string);
      if (!live) throw new Error(`mention ${mention.id} is not live in the database; a full load is needed first`);
      const differs = DERIVED.some((column) => (live[column] ?? null) !== (mention[column] ?? null) && !(column === 'confidence' && Number(live[column]) === Number(mention[column])));
      if (!differs) continue;
      if (live.decision_id) throw new Error(`mention ${mention.id} carries a reviewer decision; never overwritten`);
      if (live.narrator_id && live.narrator_id !== mention.narrator_id) throw new Error(`mention ${mention.id} would change a standing identity ${live.narrator_id} -> ${mention.narrator_id}`);
      changedMentions.push(mention);
    }

    if (onlyBases) {
      // Never onto a mention that now stands, carries a decision, or is gone; the target narrator must be live.
      const liveMentions = prodMentions;
      const bad = addedCandidates.filter((r) => { const m = liveMentions.get(r.mention_id as string); return !m || m.narrator_id || m.decision_id; });
      if (bad.length > 0) throw new Error(`${bad.length} inferred candidates sit on a mention that is gone, decided or already identified (e.g. ${bad[0].id})`);
    }
    const narratorRows = table(projection, 'narrators', 'id', 'narrator:work:');
    const known = new Set((await sql<{ id: string }[]>`select id from narrators where authority::text = 'work_register'`).map((r) => r.id));
    const newNarrators = narratorRows.filter((r) => !known.has(r.id as string));
    const newIds = new Set(newNarrators.map((r) => r.id));
    const newProfiles = table(projection, 'narrator_source_profiles', 'narrator_id', 'narrator:work:').filter((r) => newIds.has(r.narrator_id));
    const referenced = new Set(addedCandidates.map((r) => r.narrator_id as string));
    const missing = [...referenced].filter((id) => !newIds.has(id) && !prodNarratorKnown(known, id));
    console.log(JSON.stringify({ target: target.name, apply, version, newNarrators: newNarrators.length, newProfiles: newProfiles.length, addedCandidates: addedCandidates.length, changedMentions: changedMentions.length, unknownTargets: missing.length }));
    if (missing.length > 0) {
      const exist = await sql<{ id: string }[]>`select id from narrators where id = any(${missing}) and retired_at is null`;
      if (exist.length !== missing.length) throw new Error(`candidates name narrators that do not exist: ${missing.filter((id) => !exist.some((e) => e.id === id)).join(', ')}`);
    }

    class DryRun extends Error {}
    const hadithIds = [...new Set(changedMentions.map((r) => r.hadith_id as string))];
    try {
      await sql.begin(async (tx) => {
        for (const row of newNarrators) {
          await tx`insert into narrators (id, authority, authority_key, scholar_indx, name, name_ar, name_en, name_ar_normalized, placeholder_reason, name_latin, name_latin_basis, name_en_folded,
              first_seen_dataset_version_id, changed_in_dataset_version_id)
            values (${row.id}, ${row.authority}, ${row.authority_key}, ${row.scholar_indx}, ${row.name}, ${row.name_ar}, ${row.name_en}, ${row.name_ar_normalized}, ${row.placeholder_reason},
              ${row.name_latin}, ${row.name_latin_basis}, lower(unaccent(${row.name_en})), ${version}, ${version})`;
        }
        for (const row of newProfiles) {
          await tx`insert into narrator_source_profiles (narrator_id, source, assertions, licence, label_reason, asserted_by, review_state, first_seen_dataset_version_id, changed_in_dataset_version_id)
            values (${row.narrator_id}, ${row.source}, ${row.assertions}::jsonb, ${row.licence}, ${row.label_reason}, ${row.asserted_by}, ${row.review_state}, ${version}, ${version})`;
        }
        for (let start = 0; start < addedCandidates.length; start += 2000) {
          const batch = addedCandidates.slice(start, start + 2000).map((row) => ({
            id: row.id, mention_id: row.mention_id, hadith_id: row.hadith_id, narrator_id: row.narrator_id, basis: row.basis, detail: row.detail,
            source_position: row.source_position, source_ref: row.source_ref, source_assertion_origin: row.source_assertion_origin,
            first_seen_dataset_version_id: version, changed_in_dataset_version_id: version,
          }));
          await tx`insert into chain_mention_candidates ${tx(batch)}`;
        }
        for (const row of changedMentions) {
          const done = await tx`update chain_mentions set link_kind = ${row.link_kind}, resolution = ${row.resolution}, resolution_basis = ${row.resolution_basis}, narrator_id = ${row.narrator_id},
              confidence = ${row.confidence}, extraction_method = ${row.extraction_method}, identity_withheld_reason = ${row.identity_withheld_reason},
              updated_at = now(), changed_in_dataset_version_id = ${version}
            where id = ${row.id} and retired_at is null and decision_id is null`;
          if (done.count !== 1) throw new Error(`mention ${row.id}: ${done.count} rows updated`);
        }
        if (!onlyBases && hadithIds.length > 0) {
          const [{ changed }] = await tx<{ changed: number }[]>`select refresh_publication_facets(${hadithIds}::text[]) as changed`;
          console.log(`facets rows changed: ${changed}`);
        }
        if (!apply) throw new DryRun();
        if (!onlyBases && addedCandidates.length + changedMentions.length > 0) {
          const [{ refreshed }] = await tx<{ refreshed: boolean }[]>`select refresh_network() as refreshed`;
          console.log(`refresh_network: ${refreshed}`);
          if (!refreshed) throw new Error('refresh_network() was skipped; rolled back');
        }
      });
    } catch (error) {
      if (!(error instanceof DryRun)) throw error;
      console.log('dry run: every statement ran and was rolled back');
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

function prodNarratorKnown(known: Set<string>, id: string): boolean {
  return known.has(id);
}

if (process.argv[1] && /load-work-register-identities/.test(process.argv[1])) {
  main().catch((error: unknown) => { console.error(`[work-register-identities] failed: ${error instanceof Error ? error.message : String(error)}`); process.exit(1); });
}
