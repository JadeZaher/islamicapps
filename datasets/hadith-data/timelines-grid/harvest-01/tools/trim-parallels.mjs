// Third pass over harvest-01 (after trim-unbacked.mjs): gives every external_tradition_parallel an exact, verified quote in a non-stub file,
// narrows notes to what the quote says, and nulls the Zuhri rihla years. Pre-pass state is in _orig-2026-11-29/pre-trim2/.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const ROOT = 'C:/Users/atooz/Programming/experiments/islamicapps/';
const HERE = ROOT + 'datasets/hadith-data/timelines-grid/harvest-01/';
const EXT = 'datasets/sources/external/';
const BACKUP = HERE + '_orig-2026-11-29/pre-trim2/';
const names = ['citations', 'external_tradition_parallels', 'narrator_residences'];
mkdirSync(BACKUP, { recursive: true });
for (const name of names) if (!existsSync(BACKUP + name + '.jsonl')) copyFileSync(HERE + name + '.jsonl', BACKUP + name + '.jsonl');
const read = (name) => readFileSync(BACKUP + name + '.jsonl', 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
const write = (name, rows) => writeFileSync(HERE + name + '.jsonl', rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
const norm = (s) => s.replace(/~~|#/g, ' ').replace(/[\u200b\u200e\u200f]/g, '').replace(/\s+/g, ' ').trim();
const manifest = new Map(readFileSync(ROOT + EXT + 'MANIFEST.jsonl', 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.local_path, r]));
const problems = [];

const citations = read('citations');
const byId = new Map(citations.map((c) => [c.id, c]));
const parallels = read('external_tradition_parallels');

// Each spec: parallel id -> {citation id (existing or new), source file, language of quotes, exact quotes, note}
const specs = {
  'etp:h01:etcsl-flood-motif': { citation: 'cit:h01:etcsl-1-7-4', file: 'etcsl/t-1-7-4-flood-story.txt', lang: 'en',
    quotes: ['waves and windstorms had rocked the huge boat for seven days and seven nights', 'Zi-ud-sura the king prostrated himself before An and Enlil'],
    note: 'Segments D-E: a flood and a huge boat rocked for seven days and nights; King Ziusudra (Zi-ud-sura) survives and is later granted life like a god. The warning to Ziusudra falls in fragmentary segments and is not claimed.' },
  'etp:h01:etcsl-dilmun-paradise': { citation: 'cit:h01:etcsl-1-1-1', file: 'etcsl/t-1-1-1-enki-and-ninhursag.txt', lang: 'en',
    quotes: ['Pure is Dilmun land', 'The lion did not slay, the wolf was not carrying off lambs', 'May the watersrise up from it into your great basins'],
    note: 'Dilmun is pure and pristine, with no predation (lion and wolf do not kill) and water rising into basins. "Free of sickness" and "sweet springs" were removed: the file does not say them.' },
  'etp:h01:sefaria-pirkei-avot-chain': { citation: 'cit:h01:sefaria-pirkei-avot-1', file: 'sefaria/pirkei-avot-1.txt', lang: 'he',
    quotes: ['משֶׁה קִבֵּל תּוֹרָה מִסִּינַי, וּמְסָרָהּ לִיהוֹשֻׁעַ, וִיהוֹשֻׁעַ לִזְקֵנִים, וּזְקֵנִים לִנְבִיאִים, וּנְבִיאִים מְסָרוּהָ לְאַנְשֵׁי כְנֶסֶת הַגְּדוֹלָה'],
    note: 'Mishnah Avot 1:1 (Hebrew): Moses received the Torah from Sinai and passed it to Joshua, the elders, the prophets, and the Men of the Great Assembly; a chain of transmission, compared structurally to the isnad.' },
  'etp:h01:sefaria-sanhedrin-life': { citation: 'cit:h01:sefaria-sanhedrin-4-5', file: 'sefaria/mishnah-sanhedrin-4-5.txt', lang: 'he',
    quotes: ['כְּאִלּוּ אִבֵּד עוֹלָם מָלֵא', 'כְּאִלּוּ קִיֵּם עוֹלָם מָלֵא'],
    note: 'Mishnah Sanhedrin 4:5 (Hebrew): whoever destroys (or sustains) one soul is as if he destroyed (or sustained) a whole world.' },
  'etp:h01:procopius-plague-epidemiology': { citation: 'cit:h01:procopius-wars-2-22', file: 'wikisource/procopius-wars-book-2-full.txt', lang: 'en',
    quotes: ['During these times there was a pestilence, by which the whole human race came near to being annihilated', 'It started from the Aegyptians who dwell in Pelusium'],
    locator: 'Book II, ch. XXII (plague of 542 CE) (datasets/sources/external/wikisource/procopius-wars-book-2-full.txt)',
    note: 'Contemporary Byzantine account of the plague of 542 CE, beginning at Pelusium; comparative context for plague reports only. The earlier file cited here lacked these chapters and was retired.' },
  'etp:h01:hippocrates-airs-waters': { citation: 'cit:h01:hippocrates-airs-waters', file: 'wikisource/hippocrates-airs-waters-places.txt', lang: 'en',
    quotes: ['Whoever wishes to investigate medicine properly, should proceed thus: in the first place to consider the seasons of the year', 'Then the winds, the hot and the cold', 'We must also consider the qualities of the waters'],
    note: 'The physician should consider seasons, winds and the qualities of waters. The humoral framework and Abbasid tibb reception claims were removed: the quotes do not state them.' },
  'etp:h01:zuhayr-muallaqah-peace': { citation: 'cit:h01:zuhayr-peace', file: 'wikisource/muallaqah-zuhayr.txt', lang: 'ar',
    quotes: ['وَقَدْ قُلْتُمَا إِنْ نُدْرِكِ السِّلْمَ وَاسِعاً بِمَالٍ وَمَعْرُوفٍ مِنَ القَوْلِ نَسْلَمِ', 'يُنَجِّمُهَا قَوْمٌ لِقَوْمٍ غَرَامَةً'],
    note: "Zuhayr's Mu'allaqah praises the two chiefs who sought peace between 'Abs and Dhubyan with wealth and good words, blood-money paid in instalments by one people to another. The claim that this ethos was carried into early Islamic adab was removed." },
  'etp:h01:zuhayr-arabian-proverbial-lore': { citation: 'cit:h01:zuhayr-hikmah', file: 'wikisource/muallaqah-zuhayr.txt', lang: 'ar',
    quotes: ['رأَيْتُ المَنَايَا خَبْطَ عَشْوَاءَ مَنْ تُصِبْ تُمِتْهُ', 'وَمَنْ يَكُ ذَا فَضْلٍ فَيَبْخَلْ بِفَضْلِهِ عَلَى قَوْمِهِ يُسْتَغْنَ عَنْهُ وَيُذْمَمِ', 'وَمَهْمَا تَكُنْ عِنْدَ امْرِئٍ مَنْ خَلِيقَةٍ وَإِنْ خَالَهَا تَخْفَى عَلَى النَّاسِ تُعْلَمِ'],
    note: 'Closing maxims of the Mu\'allaqah: death strikes blindly like a night-blind camel; the generous-but-miserly is shunned; a hidden trait becomes known. The claim of Hijazi/Najdi oral circulation was removed.' },
};
// Locate each quote in the raw file tolerant of whitespace and Hebrew point order, and store the file's own bytes.
const escapeRegex = (c) => (/[.*+?^${}()|[\]\\]/.test(c) ? '\\' + c : c);
const MARKS = '\\u0591-\\u05C7\\u064B-\\u065F\\u0670';
function exactFromFile(raw, quote) {
  const chars = [...quote].filter((c) => !new RegExp('[\\s' + MARKS + ']').test(c));
  const match = new RegExp(chars.map(escapeRegex).join('[\\s\\u00a0' + MARKS + ']*')).exec(raw);
  return match ? match[0] : null;
}
const hasUsedZuhayr = (id) => id === 'cit:h01:zuhayr-peace' || id === 'cit:h01:zuhayr-hikmah';

const newCitationRows = new Map();
for (const [parallelId, spec] of Object.entries(specs)) {
  const raw = readFileSync(ROOT + EXT + spec.file, 'utf8');
  spec.quotes = spec.quotes.map((quote) => {
    const found = exactFromFile(raw, quote);
    if (!found || !norm(raw).includes(norm(found))) problems.push(`${parallelId}: quote not found in ${spec.file}: ${quote.slice(0, 60)}`);
    return found ? norm(found) : quote;
  });
  const record = manifest.get(EXT + spec.file);
  if (!record || record.retired) problems.push(`no live manifest entry for ${spec.file}`);
  const template = byId.get(spec.citation) ?? byId.get(parallelId === 'etp:h01:procopius-plague-epidemiology' ? 'cit:h01:procopius-wars-2-22' : 'cit:h01:muallaqah-zuhayr');
  const row = { ...template, id: spec.citation };
  delete row.quote_en; delete row.quote_ar;
  row[spec.lang === 'ar' ? 'quote_ar' : 'quote_en'] = spec.quotes.join(' … ');
  row.source_file = EXT + spec.file; row.local_path = EXT + spec.file; row.source_sha256 = record?.sha256; row.sha256 = record?.sha256;
  if (spec.lang === 'he') row.locator = `${row.locator} (quote is the Hebrew text in the file)`;
  if (parallelId === 'etp:h01:procopius-plague-epidemiology') {
    row.locator = 'Book II, ch. XXII (plague of 542 CE)';
    row.url = 'https://en.wikisource.org/wiki/History_of_the_Wars/Book_II';
    row.edition = { ...row.edition, url: row.url };
  }
  if (hasUsedZuhayr(spec.citation)) row.locator = `Mu'allaqah of Zuhayr (${spec.citation.endsWith('peace') ? 'peacemaking verses' : 'closing maxims'})`;
  newCitationRows.set(spec.citation, row);
}
if (problems.length) { console.log('PROBLEMS:\n' + problems.join('\n')); process.exit(1); }

const outParallels = parallels.map((p) => {
  const spec = specs[p.id];
  if (!spec) { problems.push(`unhandled parallel ${p.id}`); return p; }
  return { ...p, citation_id: spec.citation, note: spec.note, ...(spec.locator ? { locator: spec.locator } : { locator: p.locator.replace(/ \(datasets.*$/, '') + ` (${EXT}${spec.file})` }) };
});
const outResidences = read('narrator_residences').map((r) => (r.id === 'nr:h01:zuhri:damascus:rihla_visit' ? { ...r, year_min: null, year_max: null, precision: null } : r));
const outCitations = [...citations.filter((c) => !newCitationRows.has(c.id) && c.id !== 'cit:h01:muallaqah-zuhayr' && c.id !== 'cit:h01:procopius-wars-2-22'), ...newCitationRows.values()];
// keep citations other rows (snapshots, affiliations, residences) still use
const stillUsed = new Set([...outParallels, ...outResidences,
  ...['place_snapshots', 'narrator_affiliations'].flatMap((n) => readFileSync(HERE + n + '.jsonl', 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))].map((r) => r.citation_id));
const dangling = [...stillUsed].filter((id) => !outCitations.some((c) => c.id === id));
if (dangling.length || problems.length) { console.log('PROBLEMS:\n' + [...problems, ...dangling.map((d) => 'dangling citation ' + d)].join('\n')); process.exit(1); }
write('citations', outCitations);
write('external_tradition_parallels', outParallels);
write('narrator_residences', outResidences);
console.log({ citations: outCitations.length, parallels: outParallels.length, removedCitations: ['cit:h01:muallaqah-zuhayr', 'cit:h01:procopius-wars-2-22'].filter((id) => !outCitations.some((c) => c.id === id)) });
