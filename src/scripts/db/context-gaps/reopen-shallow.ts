/**
 * One-off (owner ruling 2026-12-01): retire `no_source_found` outcomes that fail the search ladder (fewer than 3
 * distinct works), famous-figure negatives on dates/residences/locations, and every identity negative decided under the
 * old kunya-mandatory rule, so a resume researches them again. Then returns affected ledger tasks to pending.
 *
 * Usage: npx tsx src/scripts/db/context-gaps/reopen-shallow.ts --ledgers reviews/ai/context-gaps/runs/full-02/ledger.json[,...]
 *          [--dry-run] --database production --confirm-production
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import postgres from 'postgres';
import { connectionOptions } from '../../../db/connection-options';
import { resolveTargetDatabase } from '../../../db/target-database';
import { FAMOUS_REQUIRED_FIELDS, shallowReason } from './search-ladder';

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const ledgers = (argv[argv.indexOf('--ledgers') + 1] ?? '').split(',').filter(Boolean);
  const target = resolveTargetDatabase(argv, { required: true });
  const db = postgres(target.url, { ...connectionOptions(target.url, 1), onnotice: () => {} });
  try {
    const rows = await db`select o.id, o.subject_kind, o.subject_id, o.field, o.searched_sources, o.run_id,
        (n.authority::text in ('imam_register', 'work_register') or coalesce(p.lexicon_grade_label, '') ilike 'Comp.%' or b.tabaqah_class::text = 'SAHABA') as famous
      from context_gap_outcomes o
      left join narrators n on n.id = o.subject_id
      left join narrator_lexicon_profiles p on p.narrator_id = o.subject_id and p.retired_at is null
      left join narrator_bios b on b.narrator_id = o.subject_id and b.retired_at is null
      where o.retired_at is null and o.outcome = 'no_source_found'`;
    const reasons: Record<string, number> = {};
    const reopen: Array<{ id: string; subject: string; reason: string; run: string; field: string }> = [];
    for (const row of rows) {
      const searched = Array.isArray(row.searched_sources) ? row.searched_sources.map(String) : [];
      const reason = row.field === 'identity' ? 'identity rule changed (kunya no longer required)'
        : row.famous && FAMOUS_REQUIRED_FIELDS.includes(String(row.field)) ? 'famous figure'
        : shallowReason(searched) ? 'shallow (< 3 works)' : null;
      if (!reason) continue;
      reasons[reason] = (reasons[reason] ?? 0) + 1;
      reopen.push({ id: String(row.id), subject: String(row.subject_id), reason, run: String(row.run_id), field: String(row.field) });
    }
    const byRun: Record<string, number> = {};
    const byField: Record<string, number> = {};
    for (const item of reopen) { byRun[item.run] = (byRun[item.run] ?? 0) + 1; byField[item.field] = (byField[item.field] ?? 0) + 1; }
    if (!dryRun && reopen.length) {
      await db`update context_gap_outcomes set retired_at = now(), note = coalesce(note, '') || ' [reopened 2026-12-01: search ladder / identity rule]'
        where id = any(${reopen.map((item) => item.id)})`;
    }
    const subjects = new Set(reopen.map((item) => item.subject));
    const ledgerChanges: Record<string, number> = {};
    for (const path of ledgers) {
      const ledger = JSON.parse(readFileSync(path, 'utf8')) as { tasks: Record<string, { file: string; status: string; reopened?: string }> };
      let changed = 0;
      for (const task of Object.values(ledger.tasks)) {
        if (task.status === 'pending' || task.status === 'running') continue;
        const text = readFileSync(task.file, 'utf8');
        if ([...subjects].some((subject) => text.includes(`"${subject}"`))) {
          task.status = 'pending';
          task.reopened = '2026-12-01 search ladder';
          changed += 1;
        }
      }
      ledgerChanges[path] = changed;
      if (!dryRun && changed) { writeFileSync(`${path}.tmp`, JSON.stringify(ledger, null, 1)); renameSync(`${path}.tmp`, path); }
    }
    console.log(JSON.stringify({ dry_run: dryRun, negatives: rows.length, reopened: reopen.length, reasons, by_run: byRun, by_field: byField, ledger_tasks_to_pending: ledgerChanges }, null, 1));
  } finally {
    await db.end({ timeout: 5 });
  }
}

void main();
