/**
 * Lists the rows a gap-fill run created or edited, with the claim and its citation, for the verifier lane (read-only).
 * Usage: npx tsx src/scripts/db/context-gaps/run-writes.ts --run RUN --database production --confirm-production
 */
import postgres from 'postgres';
import { connectionOptions } from '../../../db/connection-options';
import { resolveTargetDatabase } from '../../../db/target-database';

const CLAIMS: Record<string, { table: string; key: string; claim: string; reviewTable: string }> = {
  narrator_bios: { table: 'narrator_bios', key: 'narrator_id', claim: `'death ' || coalesce(t.death_year_hijri::text, '-') || ' birth ' || coalesce(t.birth_year_hijri::text, '-')`, reviewTable: 'bios' },
  narrator_residences: { table: 'narrator_residences', key: 'id', claim: `t.role || ' at ' || t.location_id || coalesce(' ' || t.year_min || '-' || t.year_max, '')`, reviewTable: 'residences' },
  narrator_affiliations: { table: 'narrator_affiliations', key: 'id', claim: `t.kind || ': ' || t.label`, reviewTable: 'affiliations' },
  historical_events: { table: 'historical_events', key: 'id', claim: `t.title || ' (' || t.start_year_hijri || coalesce('-' || t.end_year_hijri, '') || ', ' || coalesce(t.location_id, '?') || ')'`, reviewTable: 'events' },
  place_snapshots: { table: 'place_snapshots', key: 'id', claim: `t.location_id || ' ' || t.year_min || '-' || t.year_max || ' ' || coalesce(t.social_norms::text, '') || coalesce(t.material_culture::text, '')`, reviewTable: 'snapshots' },
  narrator_lifespan_estimates: { table: 'narrator_lifespan_estimates', key: 'id', claim: `t.bound || ' ' || t.year_hijri || ' (' || t.basis || '): ' || t.reasoning`, reviewTable: 'lifespans' },
  narrator_locations: { table: 'narrator_locations', key: 'id', claim: `t.relation::text || ' ' || t.location_id`, reviewTable: 'locations' },
  external_tradition_parallels: { table: 'external_tradition_parallels', key: 'id', claim: `t.hadith_id || ' ~ ' || t.source_work || ' ' || coalesce(t.locator, '') || ' [' || coalesce(t.isra_iliyyat_status::text, 'not assessed') || '] report clause: ' || coalesce(t.hadith_quote_ar, '') || ' | ' || coalesce(t.note, '')`, reviewTable: 'parallels' },
  hadith_motif_tags: { table: 'hadith_motif_tags', key: 'id', claim: `t.hadith_id || ' tagged ' || t.motif_tag_id || ' by clause: ' || coalesce(t.quote_ar, '')`, reviewTable: 'motifs' },
  locations: { table: 'locations', key: 'id', claim: `t.name || ' (' || t.latitude || ',' || t.longitude || ')'`, reviewTable: '-' },
  entity_external_ids: { table: 'entity_external_ids', key: 'id', claim: `t.entity_id || ' ' || t.scheme || ' ' || t.external_id`, reviewTable: '-' },
};

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const runId = argv[argv.indexOf('--run') + 1];
  const target = resolveTargetDatabase(argv, { required: true });
  const db = postgres(target.url, { ...connectionOptions(target.url, 1), onnotice: () => {} });
  try {
    const agentsArg = argv.includes('--agents') ? argv[argv.indexOf('--agents') + 1].split(',') : null;
    const written = (await db`select distinct row_table, row_id, agent_id from context_gap_writes where run_id = ${runId} and action in ('create', 'edit') and row_table <> 'citations'`)
      .filter((row) => !agentsArg || agentsArg.includes(String(row.agent_id)));
    // Default: only rows no verifier has decided yet (resume-safe); --all lists decided rows too.
    const decided = argv.includes('--all') ? new Set<string>() : new Set((await db`select distinct row_id from context_gap_writes
      where run_id = ${runId} and action in ('review', 'reject')`).map((row) => String(row.row_id)));
    for (const { row_table: rowTable, row_id: rowId } of written) {
      if (decided.has(String(rowId))) continue;
      const spec = CLAIMS[String(rowTable)];
      if (!spec) continue;
      const citationColumn = spec.table === 'hadith_motif_tags' ? `null` : spec.table === 'locations' ? `t.cited_in_citation_ids[1]` : spec.table === 'narrator_lifespan_estimates' ? `t.citation_ids[1]` : `t.citation_id`;
      const narratorColumn = ['historical_events', 'place_snapshots', 'locations', 'external_tradition_parallels', 'hadith_motif_tags'].includes(spec.table) ? 'null' : spec.table === 'entity_external_ids' ? 't.entity_id' : 't.narrator_id';
      const [row] = await db.unsafe(`select ${spec.claim} as claim, ${narratorColumn} as narrator_id, c.id as citation_id, coalesce(c.quote_ar, c.quote_en) as quote,
          c.source_file, c.locator, c.review_state::text as citation_state, c.claim_meta->>'confidence' as confidence, c.claim_meta->>'inference' as inference
        from ${spec.table} t left join citations c on c.id = ${citationColumn} where t.${spec.key}::text = $1`, [String(rowId)]);
      if (row) console.log(JSON.stringify({ table: spec.reviewTable, row_table: rowTable, id: rowId, ...row }));
    }
  } finally {
    await db.end({ timeout: 5 });
  }
}

void main();
