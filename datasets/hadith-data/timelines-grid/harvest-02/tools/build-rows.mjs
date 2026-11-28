// Generates harvest-02 jsonl files and verifies every quoted passage against the fetched source file.
import { readFileSync, writeFileSync } from 'node:fs';
import { MIZZI_ENTRIES } from './spec-narrators.mjs';
import { SOURCE_CITATIONS, PLACE_SNAPSHOTS, PARALLELS } from './spec-places.mjs';

const ROOT = 'C:/Users/atooz/Programming/experiments/islamicapps/';
const OUT = ROOT + 'datasets/hadith-data/timelines-grid/harvest-02/';
const EXT = 'datasets/sources/external/';
const manifestBySourcePath = new Map(readFileSync(ROOT + EXT + 'MANIFEST.jsonl', 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.local_path, r]));

export const norm = (s) => s.replace(/~~|#/g, ' ').replace(/PageV\d+P\d+/g, ' ').replace(/\bms\d+\b/g, ' ').replace(/\(\d+\)/g, ' ')
  .replace(/[\u200b\u200e\u200f]/g, '').replace(/\s+([،,:.])/g, '$1').replace(/\s+/g, ' ').trim();

const problems = [];
const fileCache = new Map();
function sourceText(relative) {
  if (!fileCache.has(relative)) fileCache.set(relative, norm(readFileSync(ROOT + EXT + relative, 'utf8')));
  return fileCache.get(relative);
}
function manifestFor(relative) {
  const record = manifestBySourcePath.get(EXT + relative);
  if (!record) problems.push(`no manifest entry for ${relative}`);
  return record;
}
function verify(citationId, relative, quotes) {
  const haystack = sourceText(relative);
  for (const q of quotes) if (!haystack.includes(norm(q))) problems.push(`${citationId}: quote not found in ${relative}: ${q.slice(0, 80)}`);
}

const citations = [];
const addCitation = (row) => citations.push(row);

// ---- source citations (places, parallels) ----
for (const c of SOURCE_CITATIONS) {
  verify(c.id, c.file, c.quotes);
  const record = manifestFor(c.file);
  const row = {
    id: c.id, work_id: c.work.id, edition_id: c.edition.id, locator: c.locator, url: c.url,
    ...(c.lang === 'ar' ? { quote_ar: c.quotes.join(' … '), quote_en: c.quoteEn } : { quote_en: c.quotes.join(' … ') }),
    review_state: 'candidate_only', source_file: EXT + c.file, source_sha256: record?.sha256, local_path: EXT + c.file, sha256: record?.sha256,
    ...(c.line ? { source_span: { line: c.line } } : {}), work: c.work, edition: c.edition,
  };
  addCitation(row);
}

// ---- Mizzi per-narrator citations, residences, affiliations ----
const MIZZI_PATH = 'openiti-0742Mizzi.TahdhibKamal/0742Mizzi.TahdhibKamal.Shamela0003722-ara1.mARkdown';
const mizziRecord = manifestFor(MIZZI_PATH);
const mizziLines = readFileSync(ROOT + EXT + MIZZI_PATH, 'utf8').split('\n');
const mizziWork = { id: 'work:h02:mizzi-tahdhib-al-kamal', title: 'Tahdhib al-Kamal fi Asma\' al-Rijal', title_ar: 'تهذيب الكمال في أسماء الرجال', author: 'Yusuf ibn Abd al-Rahman al-Mizzi', author_death_year_hijri: 742 };
const mizziEdition = { id: 'edition:h02:mizzi-openiti-shamela0003722', work_id: mizziWork.id, editor: 'Bashshar Awwad Ma\'ruf (ed.), via OpenITI', publisher: 'Mu\'assasat al-Risala, Beirut; OpenITI (CC BY-NC-SA 4.0), Shamela0003722-ara1', place: 'Beirut', year: '1980', locator_scheme: 'entry_number', url: 'https://raw.githubusercontent.com/OpenITI/0750AH/3a235a291ba442ce3795048254675dc0a2361f52/data/0742Mizzi/0742Mizzi.TahdhibKamal/0742Mizzi.TahdhibKamal.Shamela0003722-ara1.mARkdown', rights_status: 'cleared' };
const residences = [];
const affiliations = [];
for (const e of MIZZI_ENTRIES) {
  const header = mizziLines[e.line - 1];
  const entryNumber = (/\$+\s*\(?(\d+)\)?/.exec(header) || [])[1];
  let end = e.line; while (end < mizziLines.length && !mizziLines[end].startsWith('### ')) end++;
  const body = norm(mizziLines.slice(e.line - 1, end).join(' '));
  for (const s of e.segments) if (!body.includes(norm(s))) problems.push(`mizzi ${e.key}: segment not found: ${s.slice(0, 60)}`);
  const citationId = `cit:h02:mizzi-${e.key}`;
  addCitation({
    id: citationId, work_id: mizziWork.id, edition_id: mizziEdition.id, locator: `Tahdhib al-Kamal, entry ${entryNumber} (OpenITI file line ${e.line})`,
    url: mizziEdition.url, quote_ar: e.segments.join(' … '), quote_en: e.en, review_state: 'candidate_only',
    source_file: EXT + MIZZI_PATH, source_sha256: mizziRecord?.sha256, local_path: EXT + MIZZI_PATH, sha256: mizziRecord?.sha256,
    source_span: { line: e.line, entry: entryNumber ? Number(entryNumber) : null }, work: mizziWork, edition: mizziEdition,
  });
  for (const r of e.residences) residences.push({ id: `nr:h02:${r.id}`, narrator_id: e.narrator, location_id: r.location, year_min: r.yearMin, year_max: r.yearMax, precision: r.precision, role: r.role, citation_id: citationId, review_state: 'candidate_only' });
  e.affiliations.forEach((a, index) => affiliations.push({ id: `na:h02:${e.key}:${a.kind}${index}`, narrator_id: e.narrator, kind: a.kind, label: a.label, note: a.note, citation_id: citationId, review_state: 'candidate_only' }));
}

const snapshots = PLACE_SNAPSHOTS.map((p) => ({
  id: p.id, location_id: p.location, year_min: p.yearMin, year_max: p.yearMax, precision: p.precision, polity_or_ruler: p.polity,
  dominant_schools: p.schools, religious_communities: p.communities, languages: p.languages, ethnographic_notes: p.notes,
  social_norms: { ...p.social, source_file: EXT + SOURCE_CITATIONS.find((c) => c.id === p.citation).file }, material_culture: p.material,
  citation_id: p.citation, review_state: 'candidate_only',
}));
const parallels = PARALLELS.map((p) => ({
  id: p.id, hadith_id: p.hadith, tradition_source: p.tradition, relation_type: p.relation, source_work: p.sourceWork,
  locator: p.locator, note: p.note, citation_id: p.citation, review_state: 'candidate_only',
}));

const usedCitations = new Set([...snapshots, ...parallels, ...residences, ...affiliations].map((r) => r.citation_id));
for (const c of citations) if (!usedCitations.has(c.id)) problems.push(`citation never referenced: ${c.id}`);
for (const id of usedCitations) if (!citations.find((c) => c.id === id)) problems.push(`row references unknown citation ${id}`);

const writeJsonl = (name, rows) => writeFileSync(OUT + name + '.jsonl', rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
if (problems.length) { console.log('PROBLEMS:\n' + problems.join('\n')); process.exitCode = 1; }
else {
  writeJsonl('citations', citations); writeJsonl('place_snapshots', snapshots); writeJsonl('narrator_residences', residences);
  writeJsonl('narrator_affiliations', affiliations); writeJsonl('external_tradition_parallels', parallels);
  console.log({ citations: citations.length, place_snapshots: snapshots.length, narrator_residences: residences.length, narrator_affiliations: affiliations.length, external_tradition_parallels: parallels.length });
}
