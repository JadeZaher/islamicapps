// Nulls year_min / year_max / precision on residence and snapshot rows (harvest-01 and harvest-02) whose years no verified quote states.
// KEEP lists name the rows (and bounds) whose quote states the year; everything else with a year is nulled. Originals: <harvest>/_orig-2026-11-29/pre-null-years/.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const BASE = 'C:/Users/atooz/Programming/experiments/islamicapps/datasets/hadith-data/timelines-grid/';
const files = ['narrator_residences', 'place_snapshots'];

// bounds kept per row id: 'both' | 'min' | 'max'. Absent id = null both.
const keep = {
  'harvest-01': {
    'nr:h01:sufyan-thawri:basra:died': 'both', // quote: died in Sha'ban 161
  },
  'harvest-02': {
    'nr:h02:malik:medina:died': 'both', 'nr:h02:ibn-uyaynah:makkah:died': 'both', 'nr:h02:abu-salama:medina:died': 'both', 'nr:h02:dhakwan:medina:died': 'both',
    'nr:h02:ibn-abbas:taif:died': 'both', 'nr:h02:ibn-rahawayh:nishapur:died': 'both', 'nr:h02:yunus-ayli:egypt:died': 'both', 'nr:h02:ibn-muthanna:basra:died': 'both',
    'ps:h02:egypt:19ah-21ah-conquest': 'min', // quote states "the year 19"; 21 is not stated
    'ps:h02:makkah:13ah-80ah-floods': 'max', // quote states "the year 80"; 13 is not stated
    'ps:h02:iraq:16ah-madain-tigris-crossing': 'both', // quote states "the year 16"
  },
};

const counts = {};
for (const harvest of Object.keys(keep)) {
  const dir = BASE + harvest + '/';
  const backup = dir + '_orig-2026-11-29/pre-null-years/';
  mkdirSync(backup, { recursive: true });
  for (const name of files) {
    if (!existsSync(backup + name + '.jsonl')) copyFileSync(dir + name + '.jsonl', backup + name + '.jsonl');
    const rows = readFileSync(backup + name + '.jsonl', 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
    let nulled = 0; let partial = 0; let kept = 0;
    const out = rows.map((row) => {
      if (row.year_min == null && row.year_max == null) return row;
      const mode = keep[harvest][row.id];
      if (mode === 'both') { kept++; return row; }
      if (mode === 'min') { partial++; return { ...row, year_max: null }; }
      if (mode === 'max') { partial++; return { ...row, year_min: null }; }
      nulled++;
      return { ...row, year_min: null, year_max: null, precision: null };
    });
    writeFileSync(dir + name + '.jsonl', out.map((row) => JSON.stringify(row)).join('\n') + '\n');
    counts[`${harvest}/${name}`] = { fullyNulled: nulled, oneBoundNulled: partial, keptAsStated: kept };
  }
}
console.log(counts);
