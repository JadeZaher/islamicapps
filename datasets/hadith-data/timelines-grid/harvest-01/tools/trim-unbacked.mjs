// Second pass over harvest-01 (run after rebuild-ibnsad.mjs): trims place-snapshot / affiliation / residence fields that no verified quote supports,
// re-cites the survivors to real chapter files, and retires rows nothing backs. Originals of this pass live in _orig-2026-11-29/pre-trim/.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';

const ROOT = 'C:/Users/atooz/Programming/experiments/islamicapps/';
const HERE = ROOT + 'datasets/hadith-data/timelines-grid/harvest-01/';
const EXT = 'datasets/sources/external/';
const BACKUP = HERE + '_orig-2026-11-29/pre-trim/';
const names = ['citations', 'place_snapshots', 'narrator_residences', 'narrator_affiliations'];
mkdirSync(BACKUP, { recursive: true });
for (const name of names) if (!existsSync(BACKUP + name + '.jsonl')) copyFileSync(HERE + name + '.jsonl', BACKUP + name + '.jsonl');
const read = (name) => readFileSync(BACKUP + name + '.jsonl', 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
const write = (name, rows) => writeFileSync(HERE + name + '.jsonl', rows.map((row) => JSON.stringify(row)).join('\n') + '\n');

const norm = (s) => s.replace(/~~|#/g, ' ').replace(/PageV\d+P\d+/g, ' ').replace(/\bms\d+\b/g, ' ').replace(/\(\d+\)/g, ' ')
  .replace(/&#\d+;/g, ' ').replace(/[\u200b\u200e\u200f]/g, '').replace(/\s+([،,:.])/g, '$1').replace(/\s+/g, ' ').trim();
const manifest = new Map(readFileSync(ROOT + EXT + 'MANIFEST.jsonl', 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.local_path, r]));
const problems = [];
const h02 = readFileSync(ROOT + 'datasets/hadith-data/timelines-grid/harvest-02/citations.jsonl', 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const h02ById = new Map(h02.map((c) => [c.id, c]));
const existing = read('citations');
const byId = new Map(existing.map((c) => [c.id, c]));

const newCitations = [];
function cite(id, { work, edition, locator, url, relative, quotes, quoteLang, quoteEn, entryLine }) {
  const text = readFileSync(ROOT + EXT + relative, 'utf8');
  let body;
  if (entryLine) { const lines = text.split('\n'); let end = entryLine; while (end < lines.length && !lines[end].startsWith('### ')) end++; body = norm(lines.slice(entryLine - 1, end).join(' ')); } else body = norm(text);
  for (const q of quotes) if (!body.includes(norm(q))) problems.push(`${id}: quote not found in ${relative}: ${q.slice(0, 60)}`);
  const record = manifest.get(EXT + relative);
  if (!record) problems.push(`no manifest for ${relative}`);
  newCitations.push({
    id, work_id: work.id, edition_id: edition.id, locator, url, [quoteLang === 'ar' ? 'quote_ar' : 'quote_en']: quotes.join(' … '),
    ...(quoteLang === 'ar' ? { quote_en: quoteEn } : {}), review_state: 'candidate_only',
    source_file: EXT + relative, source_sha256: record?.sha256, local_path: EXT + relative, sha256: record?.sha256,
    ...(entryLine ? { source_span: { line: entryLine } } : {}), work, edition,
  });
}
const madinah = h02ById.get('cit:h02:baladhuri-p1-madinah');
const damascus = h02ById.get('cit:h02:baladhuri-p2-damascus');
const zuhayr = byId.get('cit:h01:muallaqah-zuhayr');
const sad = byId.get('cit:h01:ibnsad-zuhri');

cite('cit:h01:zuhayr-makkah-diyah', { work: zuhayr.work, edition: zuhayr.edition, locator: "Mu'allaqah of Zuhayr, vv. 16-22 (the House; blood-money)", url: zuhayr.url, relative: 'wikisource/muallaqah-zuhayr.txt', quoteLang: 'ar',
  quotes: ['فَأَقْسَمْتُ بِالْبَيْتِ الذِّي طَافَ حَوْلَهُ رِجَالٌ بَنَوْهُ مِنْ قُرَيْشٍ وَجُرْهُمِ', 'تُعَفِّى الكُلُومُ بِالمِئينَ فَأَصْبَحَتْ يُنَجِّمُهَا مَنْ لَيْسَ فِيْهَا بِمُجْرِمِ يُنَجِّمُهَا قَوْمٌ لِقَوْمٍ غَرَامَةً'],
  quoteEn: 'I swear by the House that men of Quraysh and Jurhum built and circled; wounds are healed by the hundreds (of camels), paid as blood-money by one people to another.' });
cite('cit:h01:baladhuri-madinah', { work: madinah.work, edition: madinah.edition, locator: madinah.locator, url: madinah.url, relative: 'wikisource/baladhuri-origins-p1-ch1-madinah.txt', quoteLang: 'en',
  quotes: ['there lived in Yathrib a tribe of Jurhum and a remnant of al-ʿAmâlîḳ who lived on date-planting and wheat-growing', 'at the arrival of the Prophet in al-Madînah he wrote an agreement and made a covenant with the Jews of Yathrib', 'The Anṣâr presented to the Prophet all the unoccupied parts of their lands'] });
cite('cit:h01:baladhuri-damascus', { work: damascus.work, edition: damascus.edition, locator: damascus.locator, url: damascus.url, relative: 'wikisource/baladhuri-origins-p2-ch8-damascus.txt', quoteLang: 'en',
  quotes: ['he promises to give them security for their lives, property and churches', 'Al-Ghûṭah and its churches the Moslems took by force', 'This made the Greek fighters pour to his side'] });
cite('cit:h01:ibnsad-zuhri-damascus', { work: sad.work, edition: sad.edition, locator: "Ibn Sa'd, al-Tabaqat al-Kabir, entry 1065 (al-Zuhri; OpenITI file line 49763)", url: sad.url, relative: 'openiti-0230IbnSacd.TabaqatKubra/0230IbnSacd.TabaqatKubra.Shamela0001686-ara1.mARkdown', entryLine: 49763, quoteLang: 'ar',
  quotes: ['محمد بن مسلم بن عبيد الله بن عبد الله الأصغر بن شهاب بن عبد الله بن الحارث بن زهرة بن كلاب بن مرة', 'فرحلت إلى الشأم فدخلت مسجد دمشق', 'فدخل على عبد الملك بن مروان'],
  quoteEn: "Muhammad ibn Muslim ... ibn Shihab ... ibn Zuhra ibn Kilab ibn Murra; 'I travelled to Syria and entered the mosque of Damascus'; he entered upon 'Abd al-Malik ibn Marwan." });
if (problems.length) { console.log('PROBLEMS:\n' + problems.join('\n')); process.exit(1); }

const trims = [];
const snapshots = [];
for (const row of read('place_snapshots')) {
  if (row.id === 'ps:h01:kufa:40ah-161ah') { trims.push(`${row.id}: row retired (Baladhuri Sawad chapter does not describe Kufa)`); continue; }
  const before = JSON.stringify(row);
  const keep = (fields) => { for (const key of Object.keys(fields)) row[key] = fields[key]; };
  if (row.id === 'ps:h01:basra:17ah-110ah') {
    keep({ polity_or_ruler: null, dominant_schools: [], religious_communities: {}, languages: [],
      ethnographic_notes: "Home of al-Hasan, a mawla, called 'the shaykh of Basra', who also served in the judgeship (Ibn Sa'd).",
      social_norms: { mawali_mobility: 'freedman_scholar_and_judge', source_file: EXT + 'openiti-0230IbnSacd.TabaqatKubra/0230IbnSacd.TabaqatKubra.Shamela0001686-ara1.mARkdown' }, material_culture: {} });
  } else if (row.id === 'ps:h01:makkah:pre-hijri-600ce') {
    keep({ citation_id: 'cit:h01:zuhayr-makkah-diyah', polity_or_ruler: null, dominant_schools: [], religious_communities: {}, languages: ['Arabic'],
      ethnographic_notes: "The House (al-bayt) was circled and built by men of Quraysh and Jurhum; Zuhayr's Mu'allaqah praises chiefs who paid blood-money (diyah) to end the war between 'Abs and Dhubyan.",
      social_norms: { dispute_resolution: 'blood_money_diyah', source_file: EXT + 'wikisource/muallaqah-zuhayr.txt' }, material_culture: {} });
  } else if (row.id === 'ps:h01:medina:1ah-40ah') {
    keep({ citation_id: 'cit:h01:baladhuri-madinah', polity_or_ruler: null, dominant_schools: [], religious_communities: { jewish: 'present' }, languages: [],
      ethnographic_notes: "Yathrib: oasis of date-planting and wheat-growing; on arrival the Prophet made a covenant with its Jews, and the Ansar offered him their unoccupied lands (al-Baladhuri).",
      social_norms: { communal_pact: 'covenant_with_the_jews_of_yathrib', source_file: EXT + 'wikisource/baladhuri-origins-p1-ch1-madinah.txt' }, material_culture: { agriculture: 'date_planting_and_wheat_growing' } });
  } else if (row.id === 'ps:h01:damascus:14ah-132ah') {
    keep({ citation_id: 'cit:h01:baladhuri-damascus', polity_or_ruler: null, dominant_schools: [], religious_communities: { christian: 'present' }, languages: [],
      ethnographic_notes: "Conquered city (c. 14 AH) with churches; Khalid's grant promised its inhabitants security for lives, property and churches; Greek fighters defended it (al-Baladhuri).",
      social_norms: { communal_coexistence: 'security_for_lives_property_and_churches_by_grant', source_file: EXT + 'wikisource/baladhuri-origins-p2-ch8-damascus.txt' }, material_culture: {} });
  } else { snapshots.push(row); continue; }
  trims.push(`${row.id}: trimmed (fields before: ${before.length} chars)`);
  snapshots.push(row);
}
write('place_snapshots', snapshots);

const affiliations = read('narrator_affiliations').map((row) => {
  if (row.id === 'na:h01:zuhri:tribe') { trims.push(`${row.id}: re-cited to Ibn Sa'd; note reduced to nasab/Qurashi`); return { ...row, citation_id: 'cit:h01:ibnsad-zuhri-damascus', note: "Ibn Sa'd gives the nasab ... ibn Zuhra ibn Kilab ibn Murra and has him call himself a man of Quraysh; the Umayyad court patronage claim was removed (the text only records his audience with 'Abd al-Malik)." }; }
  return row;
});
write('narrator_affiliations', affiliations);

const residences = read('narrator_residences').map((row) => {
  if (row.id === 'nr:h01:zuhri:damascus:taught') {
    trims.push(`${row.id}: replaced by nr:h01:zuhri:damascus:rihla_visit (role taught->rihla_visit, years 95-124 -> 65-86 = 'Abd al-Malik's caliphate)`);
    return { ...row, id: 'nr:h01:zuhri:damascus:rihla_visit', role: 'rihla_visit', year_min: 65, year_max: 86, precision: 'circa', citation_id: 'cit:h01:ibnsad-zuhri-damascus' };
  }
  return row;
});
write('narrator_residences', residences);

const used = new Set([...snapshots, ...affiliations, ...residences].map((r) => r.citation_id));
const parallels = readFileSync(HERE + 'external_tradition_parallels.jsonl', 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
for (const p of parallels) used.add(p.citation_id);
const finalCitations = [...existing, ...newCitations].filter((c) => used.has(c.id));
write('citations', finalCitations);
console.log(trims.join('\n'));
console.log({ citations: finalCitations.length, place_snapshots: snapshots.length, narrator_residences: residences.length, narrator_affiliations: affiliations.length, droppedCitations: [...existing, ...newCitations].filter((c) => !used.has(c.id)).map((c) => c.id) });
