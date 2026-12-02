/**
 * Gate for a gap-fill run (read-only): every packet field has an outcome, every citation written in the run still
 * re-verifies (quote in a checksummed file), and a per-field filled / no_source_found / missing tally.
 * Exit 1 on a missing outcome or a failing citation. See ./AGENTS.md §"No gaps".
 *
 * Usage: npx tsx src/scripts/db/context-gaps/check-run.ts --run RUN --packets DIR [--out report.json] --database production --confirm-production
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { connectionOptions } from '../../../db/connection-options';
import { resolveTargetDatabase } from '../../../db/target-database';
import { shallowReason } from './search-ladder';
import { checkQuote, loadManifest } from './sources';

type Row = Record<string, unknown>;

/** Fields a topic packet must close: events:<track> for each missing track, a snapshot, and a gazetteer place when unresolved. */
export function topicFields(topic: Row): string[] {
  const fields = ((topic.missing_tracks as string[] | undefined) ?? []).map((track) => `events:${track}`);
  if (topic.needs_snapshot !== false && topic.kind === 'place_period') fields.push('snapshots');
  if (topic.needs_gazetteer_location === true) fields.push('locations');
  return fields;
}

function argument(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : undefined;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const runId = argument(argv, 'run');
  const packetDir = argument(argv, 'packets');
  if (!runId || !packetDir) throw new Error('--run and --packets are required');
  // --packets is a directory of task files or one task file.
  const files = statSync(packetDir).isDirectory() ? readdirSync(packetDir).filter((file) => file.endsWith('.jsonl')).map((file) => join(packetDir, file)) : [packetDir];
  const packets = files
    .flatMap((file) => readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as Row));
  const target = resolveTargetDatabase(argv, { required: true });
  const db = postgres(target.url, { ...connectionOptions(target.url, 1), onnotice: () => {} });
  try {
    const outcomes = await db`select subject_kind, subject_id, field, outcome, row_ids, searched_sources from context_gap_outcomes where retired_at is null`;
    const outcomeOf = (kind: string, ids: string[], field: string) => outcomes.find((o) => o.subject_kind === kind && ids.includes(String(o.subject_id)) && o.field === field);
    const tally: Record<string, { filled: number; no_source_found: number; missing: number }> = {};
    const missing: string[] = [];
    for (const packet of packets) {
      const isTopic = typeof packet.key === 'string';
      const ids = isTopic ? [String(packet.key)] : (packet.records as Row[]).map((record) => String(record.id));
      const fields = isTopic ? topicFields(packet) : Object.keys(packet.gaps as Row);
      for (const field of fields) {
        const found = outcomeOf(isTopic ? 'topic' : 'narrator', ids, field);
        tally[field] ??= { filled: 0, no_source_found: 0, missing: 0 };
        // A shallow no_source_found (fewer than MIN_WORKS distinct works searched) does not close a field.
        const shallow = found?.outcome === 'no_source_found' && shallowReason(Array.isArray(found.searched_sources) ? found.searched_sources.map(String) : []);
        if (found && !shallow) tally[field][found.outcome as 'filled' | 'no_source_found'] += 1;
        else if (shallow) { tally[field].missing += 1; missing.push(`${ids[0]}:${field} (shallow: ${shallow})`); }
        else if (!found) { tally[field].missing += 1; missing.push(`${ids[0]}:${field}`); }
      }
    }
    const writes = await db`select row_table, action, count(*)::int as n from context_gap_writes where run_id = ${runId} group by 1, 2 order by 1, 2`;
    const citations = await db`select c.id, c.source_file, c.quote_ar, c.quote_en, c.review_state::text as state from citations c
      where c.id in (select row_id from context_gap_writes where run_id = ${runId} and row_table = 'citations')`;
    const manifest = loadManifest();
    const badCitations = citations.filter((c) => ![c.quote_ar, c.quote_en].some((quote) => typeof quote === 'string' && checkQuote(String(c.source_file), quote, manifest).ok)).map((c) => c.id);
    const report = {
      run_id: runId, packets: packets.length, fields: tally, missing_outcomes: missing,
      writes, citations: citations.length, citations_by_state: citations.reduce<Record<string, number>>((acc, c) => { acc[String(c.state)] = (acc[String(c.state)] ?? 0) + 1; return acc; }, {}),
      failing_citations: badCitations, ok: missing.length === 0 && badCitations.length === 0,
    };
    const out = argument(argv, 'out');
    if (out) writeFileSync(out, `${JSON.stringify(report, null, 1)}\n`);
    console.log(JSON.stringify(report));
    process.exitCode = report.ok ? 0 : 1;
  } finally {
    await db.end({ timeout: 5 });
  }
}

if (process.argv[1] && /check-run\.ts$/.test(process.argv[1])) void main().catch((error) => { console.error(error); process.exitCode = 1; });
