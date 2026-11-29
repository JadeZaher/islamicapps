// Backs up then deletes the harvest-01 production rows that could not be re-backed (no rejected review_state exists in the enum).
// Run from repo root: npx tsx --conditions=react-server datasets/hadith-data/timelines-grid/harvest-01/tools/retire-unbacked.ts --database production --confirm-production
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolve } from 'node:path';
import postgres from 'postgres';
import { connectionOptions } from '../../../../../src/db/connection-options';
import { resolveTargetDatabase } from '../../../../../src/db/target-database';

const pass3 = process.argv.includes('--pass3');
const pass2 = process.argv.includes('--pass2');
const retired: Array<[string, string]> = pass3 ? [['citations', 'cit:h01:muallaqah-zuhayr']] : pass2 ? [
  ['place_snapshots', 'ps:h01:kufa:40ah-161ah'],
  ['narrator_residences', 'nr:h01:zuhri:damascus:taught'],
  ['citations', 'cit:h01:baladhuri-futuh-part2'],
] : [
  ['narrator_affiliations', 'na:h01:malik:legal-school'],
  ['narrator_residences', 'nr:h01:sufyan-thawri:kufa:studied'],
  ['place_snapshots', 'ps:h01:baghdad:145ah-230ah'],
  ['citations', 'cit:h01:ibn-sad-tabaqat-v7'], // last: fails loudly if anything still references it
];

async function main(): Promise<void> {
  const target = resolveTargetDatabase(process.argv.slice(2), { required: true });
  const sql = postgres(target.url, connectionOptions(target.url, 2));
  const backupPath = resolve(process.cwd(), 'datasets/hadith-data/timelines-grid/harvest-01/_orig-2026-11-29/retired-db-rows' + (pass3 ? '-pass3' : pass2 ? '-pass2' : '') + '.jsonl');
  async function main() {
try {
    const backup: string[] = [];
    for (const [table, id] of retired) {
      const rows = await sql.unsafe(`select * from ${table} where id = $1`, [id]);
      for (const row of rows) backup.push(JSON.stringify({ table, row }));
    }
    writeFileSync(backupPath, backup.join('\n') + '\n');
    console.log(`backed up ${backup.length} rows to ${backupPath}`);
    for (const [table, id] of retired) {
      const deleted = await sql.unsafe(`delete from ${table} where id = $1 returning id`, [id]);
      console.log(`${table} ${id}: deleted ${deleted.length}`);
    }
    for (const table of ['narrator_residences', 'narrator_affiliations', 'place_snapshots', 'citations']) {
      const [count] = await sql.unsafe(`select count(*)::int as n from ${table} where id like $1 or id like $2`, ['%:h01:%', 'cit:h01:%']);
      console.log(`${table} h01 rows now: ${count.n}`);
    }
  } finally {
    await sql.end();
  }
}

main();
