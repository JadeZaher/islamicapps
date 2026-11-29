// Builds harvest-03-resided: narrator_residences rows with role 'resided', each backed by an exact quote inside the narrator's al-Mizzi entry.
// Run: node datasets/hadith-data/timelines-grid/harvest-03-resided/tools/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const ROOT = 'C:/Users/atooz/Programming/experiments/islamicapps/';
const OUT = ROOT + 'datasets/hadith-data/timelines-grid/harvest-03-resided/';
const EXT = 'datasets/sources/external/';
const MIZZI_PATH = 'openiti-0742Mizzi.TahdhibKamal/0742Mizzi.TahdhibKamal.Shamela0003722-ara1.mARkdown';
const manifest = new Map(readFileSync(ROOT + EXT + 'MANIFEST.jsonl', 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).map((record) => [record.local_path, record]));
const record = manifest.get(EXT + MIZZI_PATH);
// Same normalisation as harvest-02/tools/build-rows.mjs.
const norm = (s) => s.replace(/~~|#/g, ' ').replace(/PageV\d+P\d+/g, ' ').replace(/\bms\d+\b/g, ' ').replace(/\(\d+\)/g, ' ')
  .replace(/[\u200b\u200e\u200f]/g, '').replace(/\s+([،,:.])/g, '$1').replace(/\s+/g, ' ').trim();
const lines = readFileSync(ROOT + EXT + MIZZI_PATH, 'utf8').split('\n');
const h02Citations = readFileSync(ROOT + 'datasets/hadith-data/timelines-grid/harvest-02/citations.jsonl', 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
const mizziTemplate = h02Citations.find((c) => c.id.startsWith('cit:h02:mizzi-'));

const L = {
  makkah: 'location:8c2cadf547f5c2c2da5f2334', medina: 'location:f1cf53e5ddd948218f92d753', basra: 'location:77bc3893c0fbc9c2d2a95ce2',
  nishapur: 'location:76332ace81b14d42823b803c', alSham: 'location:proposed:al-sham', sanaa: 'location:b9cd711d329b3bb4abf155be', yemen: 'location:proposed:yemen',
};
// narrator, Mizzi entry line (from harvest-02/tools/spec-narrators.mjs), place, exact quotes, English gloss
const specs = [
  { key: 'ibn-uyaynah-makkah', narrator: 'narrator:rawi:20005', line: 69075, location: L.makkah, quotes: ['وكان سفيان سكن مكة ومات بها'], en: 'Sufyan settled in Mecca and died there.' },
  { key: 'ibn-rahawayh-nishapur', narrator: 'narrator:rawi:30021', line: 10447, location: L.nishapur, quotes: ['نزيل نيسابور', 'فاستوطن نيسابور إلى أن مات بها'], en: 'Resident of Nishapur ... he made Nishapur his home until he died there.' },
  { key: 'shubah-basra', narrator: 'narrator:rawi:20020', line: 78694, location: L.basra, quotes: ['انتقل إلى البصرة فسكنها'], en: 'He moved to Basra and settled in it (quoting Ibn Sa\'d).' },
  { key: 'mamar-yemen', narrator: 'narrator:rawi:20115', line: 192139, location: L.yemen, quotes: ['سكن اليمن'], en: 'He settled in Yemen.' },
  { key: 'mamar-sanaa', narrator: 'narrator:rawi:20115', line: 192139, location: L.sanaa, quotes: ['سكن صنعاء وتزوج بها'], en: 'He settled in Sana\'a and married there (al-Ijli).' },
  { key: 'ayyub-basra', narrator: 'narrator:rawi:11015', line: 18302, location: L.basra, quotes: ['وكان منزله في بني الحريش بالبصرة'], en: 'His house was among the Banu al-Harish in Basra.' },
  { key: 'abu-hurayrah-medina', narrator: 'narrator:rawi:13', line: 235079, location: L.medina, quotes: ['نزل المدينة'], en: 'He settled in Medina (per Amr ibn Ali).' },
  { key: 'zuhri-al-sham', narrator: 'narrator:rawi:11013', line: 179409, location: L.alSham, quotes: ['أبو بكر المدني، سكن الشام'], en: 'Abu Bakr al-Madani; he settled in al-Sham.' },
  { key: 'yahya-abi-kathir-medina', narrator: 'narrator:rawi:11449', line: 214908, location: L.medina, quotes: ['أقام يحيى بن أبي كثير بالمدينة عشر سنين'], en: 'Yahya ibn Abi Kathir stayed in Medina ten years.' },
];

const problems = [];
const citations = [];
const residences = [];
for (const spec of specs) {
  let end = spec.line; while (end < lines.length && !lines[end].startsWith('### ')) end++;
  const body = norm(lines.slice(spec.line - 1, end).join(' '));
  for (const quote of spec.quotes) if (!body.includes(norm(quote))) problems.push(`${spec.key}: quote not in entry at line ${spec.line}: ${quote}`);
  const entryNumber = (/\$+\s*\(?(\d+)\)?/.exec(lines[spec.line - 1]) || [])[1];
  const citationId = `cit:h03:mizzi-${spec.key}`;
  citations.push({
    ...mizziTemplate, id: citationId, locator: `Tahdhib al-Kamal, entry ${entryNumber} (OpenITI file line ${spec.line})`,
    quote_ar: spec.quotes.join(' … '), quote_en: spec.en, review_state: 'candidate_only',
    source_file: EXT + MIZZI_PATH, source_sha256: record?.sha256, local_path: EXT + MIZZI_PATH, sha256: record?.sha256,
    source_span: { line: spec.line, entry: Number(entryNumber) },
  });
  residences.push({ id: `nr:h03:${spec.key}:resided`, narrator_id: spec.narrator, location_id: spec.location, year_min: null, year_max: null, precision: null, role: 'resided', citation_id: citationId, review_state: 'candidate_only' });
}
if (!record) problems.push('no manifest record for Mizzi');
if (problems.length) { console.log('PROBLEMS:\n' + problems.join('\n')); process.exit(1); }
const write = (name, rows) => writeFileSync(OUT + name + '.jsonl', rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
write('citations', citations);
write('narrator_residences', residences);
console.log({ citations: citations.length, narrator_residences: residences.length });
