/**
 * Audited, targeted write of the owner-requested rijal identifications (`rijal_identification` candidates and the mention identity they set)
 * from a projection directory, in place of a full `db:load` while production holds data the projection does not own.
 * See `datasets/hadith-data/pg_export/AGENTS.md` §Rijal identifications.
 *
 *   npx tsx src/scripts/db/apply-rijal-identifications.ts --projection <dir>/canonical --database production --confirm-production [--apply]
 *
 * Dry run by default (every statement runs in a transaction that is rolled back). Writes exactly: the projection's `rijal_identification`
 * candidates (insert if absent) and, for the mentions they name, the identity columns the projection computed (`narrator_id`, resolution,
 * name_latin ...). Refuses a mention that is gone, carries a reviewer decision, or whose projected `narrator_id` is not the candidate's.
 * Old candidates stay (the replaced source-index claim remains visible as a candidate). Facets and the network are refreshed.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postgres from 'postgres';
import { DATA_WRITE_LOCK_KEY } from '../../db/advisory-locks';
import { resolveTargetDatabase } from '../../db/target-database';
import { parseCsv } from './load-work-register-identities';

const ACTOR = 'system:apply-rijal-identifications';
const BASIS = 'rijal_identification';
const MENTION_COLUMNS = ['link_kind', 'resolution', 'resolution_basis', 'narrator_id', 'confidence', 'extraction_method', 'identity_withheld_reason', 'name_latin', 'name_latin_basis', 'name_latin_narrator_id'] as const;

class DryRun extends Error {}

/** Rows of one projection CSV that pass `keep`, filtered while parsing so the large files stay small in memory. */
function rows(directory: string, name: string, column: string, keep: (value: string) => boolean) {
  return parseCsv(readFileSync(resolve(directory, `${name}.csv`), 'utf8'), (cells, header) => keep(cells[header.indexOf(column)] ?? '')).rows;
}

async function main() {
  const argv = process.argv.slice(2);
  const projectionIndex = argv.indexOf('--projection');
  if (projectionIndex < 0 || !argv[projectionIndex + 1]) throw new Error('usage: --projection <canonical dir> --database ... [--apply]');
  const projection = argv[projectionIndex + 1];
  const apply = argv.includes('--apply');
  const target = resolveTargetDatabase(process.argv, { required: true });

  const candidates = rows(projection, 'chain_mention_candidates', 'basis', (value) => value === BASIS);
  if (candidates.length === 0) throw new Error(`the projection has no ${BASIS} candidate`);
  const mentionIds = new Set(candidates.map((row) => row.mention_id as string));
  const mentions = rows(projection, 'chain_mentions', 'id', (value) => mentionIds.has(value));
  if (mentions.length !== mentionIds.size) throw new Error('a candidate names a mention the projection does not carry');
  for (const mention of mentions) {
    const own = candidates.filter((row) => row.mention_id === mention.id);
    if (own.length !== 1 || own[0].narrator_id !== mention.narrator_id || mention.extraction_method !== BASIS) {
      throw new Error(`projection inconsistent for ${mention.id}: the mention must stand on its one ${BASIS} candidate`);
    }
  }

  const sql = postgres(target.url, { max: 1, idle_timeout: 0, max_lifetime: null, prepare: false, onnotice: () => {}, connection: { application_name: ACTOR, statement_timeout: 300_000, lock_timeout: 10_000 } });
  try {
    const [{ locked }] = await sql<{ locked: boolean }[]>`select pg_try_advisory_lock(${String(DATA_WRITE_LOCK_KEY)}::bigint) as locked`;
    if (!locked) throw new Error('a load or migration holds the data-write lock; try again after it finishes');
    const [{ id: version }] = await sql<{ id: string }[]>`select id from dataset_versions where is_current`;
    const hadithIds = [...new Set(candidates.map((row) => row.hadith_id as string))];
    try {
      await sql.begin(async (tx) => {
        for (const mention of mentions) {
          const [live] = await tx<{ narrator_id: string | null; decision_id: string | null }[]>`select narrator_id, decision_id from chain_mentions where id = ${mention.id} and retired_at is null for update`;
          if (!live) throw new Error(`mention ${mention.id} is not live`);
          if (live.decision_id) throw new Error(`mention ${mention.id} carries a reviewer decision; never overwritten`);
          const [target] = await tx<{ ok: boolean }[]>`select (placeholder_reason is null) as ok from narrators where id = ${mention.narrator_id} and retired_at is null`;
          if (!target?.ok) throw new Error(`target ${mention.narrator_id} is missing, retired or a placeholder`);
          console.log(`${mention.id}: ${live.narrator_id ?? 'unresolved'} -> ${mention.narrator_id}`);
          const done = await tx`update chain_mentions set link_kind = ${mention.link_kind}, resolution = ${mention.resolution}, resolution_basis = ${mention.resolution_basis},
              narrator_id = ${mention.narrator_id}, confidence = ${mention.confidence}, extraction_method = ${mention.extraction_method},
              identity_withheld_reason = ${mention.identity_withheld_reason}, name_latin = ${mention.name_latin}, name_latin_basis = ${mention.name_latin_basis},
              name_latin_narrator_id = ${mention.name_latin_narrator_id}, updated_at = now(), changed_in_dataset_version_id = ${version}
            where id = ${mention.id} and retired_at is null and decision_id is null`;
          if (done.count !== 1) throw new Error(`mention ${mention.id}: ${done.count} rows updated`);
        }
        let inserted = 0;
        for (const row of candidates) {
          const done = await tx`insert into chain_mention_candidates (id, mention_id, hadith_id, narrator_id, basis, detail, source_position, source_ref, source_assertion_origin, first_seen_dataset_version_id, changed_in_dataset_version_id)
            values (${row.id}, ${row.mention_id}, ${row.hadith_id}, ${row.narrator_id}, ${row.basis}, ${row.detail}, ${row.source_position}, ${row.source_ref}, ${row.source_assertion_origin}, ${version}, ${version})
            on conflict (id) do nothing`;
          inserted += done.count;
        }
        console.log(`candidates inserted: ${inserted} of ${candidates.length}`);
        const [{ changed }] = await tx<{ changed: number }[]>`select refresh_publication_facets(${hadithIds}::text[]) as changed`;
        console.log(`facets rows changed: ${changed}`);
        if (!apply) throw new DryRun();
        const [{ refreshed }] = await tx<{ refreshed: boolean }[]>`select refresh_network() as refreshed`;
        console.log(`refresh_network: ${refreshed}`);
        if (!refreshed) throw new Error('refresh_network() was skipped; rolled back');
      });
      console.log('applied');
    } catch (error) {
      if (!(error instanceof DryRun)) throw error;
      console.log('dry run: every statement ran and was rolled back');
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error: unknown) => { console.error(`[apply-rijal-identifications] failed: ${error instanceof Error ? error.message : String(error)}`); process.exit(1); });
