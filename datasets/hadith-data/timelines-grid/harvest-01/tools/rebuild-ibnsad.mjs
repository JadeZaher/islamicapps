// Re-backs harvest-01 rows that cited the Ibn Sa'd TOC stub; reads _orig-2026-11-29/, writes harvest-01/*.jsonl.
// Every quote is verified as a substring of its entry in a checksummed file (see ../README.md).
import { readFileSync, writeFileSync } from 'node:fs';

const ROOT = 'C:/Users/atooz/Programming/experiments/islamicapps/';
const HERE = ROOT + 'datasets/hadith-data/timelines-grid/harvest-01/';
const EXT = 'datasets/sources/external/';
const manifest = new Map(
  readFileSync(ROOT + EXT + 'MANIFEST.jsonl', 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)).map((record) => [record.local_path, record]),
);
// Same normalisation as harvest-02/tools/build-rows.mjs.
const norm = (s) => s.replace(/~~|#/g, ' ').replace(/PageV\d+P\d+/g, ' ').replace(/\bms\d+\b/g, ' ').replace(/\(\d+\)/g, ' ')
  .replace(/[\u200b\u200e\u200f]/g, '').replace(/\s+([،,:.])/g, '$1').replace(/\s+/g, ' ').trim();
const readJsonl = (name) => readFileSync(HERE + '_orig-2026-11-29/' + name + '.jsonl', 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
const problems = [];

const SAD = 'openiti-0230IbnSacd.TabaqatKubra/0230IbnSacd.TabaqatKubra.Shamela0001686-ara1.mARkdown';
const MIZ = 'openiti-0742Mizzi.TahdhibKamal/0742Mizzi.TahdhibKamal.Shamela0003722-ara1.mARkdown';
const sadCommit = '0cc00c0646c81988c75a3815fe6d9a5fa65ce592';
const sadWork = { id: 'work:h01:ibn-sad-tabaqat', title: 'Kitab al-Tabaqat al-Kabir', title_ar: 'الطبقات الكبرى', author: "Muhammad ibn Sa'd", author_death_year_hijri: 230 };
const sadEdition = {
  id: 'edition:h01:ibn-sad-openiti-shamela0001686', work_id: sadWork.id,
  publisher: 'OpenITI (CC BY-NC-SA 4.0), Shamela0001686-ara1', locator_scheme: 'entry_number', rights_status: 'cleared',
  url: `https://raw.githubusercontent.com/OpenITI/0250AH/${sadCommit}/data/0230IbnSacd/0230IbnSacd.TabaqatKubra/0230IbnSacd.TabaqatKubra.Shamela0001686-ara1.mARkdown`,
};
const mizWork = { id: 'work:h02:mizzi-tahdhib-al-kamal', title: "Tahdhib al-Kamal fi Asma' al-Rijal", title_ar: 'تهذيب الكمال في أسماء الرجال', author: 'Yusuf ibn Abd al-Rahman al-Mizzi', author_death_year_hijri: 742 };
const mizEdition = {
  id: 'edition:h02:mizzi-openiti-shamela0003722', work_id: mizWork.id, editor: "Bashshar Awwad Ma'ruf (ed.), via OpenITI",
  publisher: "Mu'assasat al-Risala, Beirut; OpenITI (CC BY-NC-SA 4.0), Shamela0003722-ara1", place: 'Beirut', year: '1980', locator_scheme: 'entry_number', rights_status: 'cleared',
  url: 'https://raw.githubusercontent.com/OpenITI/0750AH/3a235a291ba442ce3795048254675dc0a2361f52/data/0742Mizzi/0742Mizzi.TahdhibKamal/0742Mizzi.TahdhibKamal.Shamela0003722-ara1.mARkdown',
};

const lineCache = new Map();
const linesOf = (relative) => {
  if (!lineCache.has(relative)) lineCache.set(relative, readFileSync(ROOT + EXT + relative, 'utf8').split('\n'));
  return lineCache.get(relative);
};
// An entry runs from its header line to the next '### ' header; quotes must sit inside that entry.
function entryBody(relative, line) {
  const all = linesOf(relative);
  let end = line;
  while (end < all.length && !all[end].startsWith('### ')) end++;
  return norm(all.slice(line - 1, end).join(' '));
}

const citations = [];
function cite(id, relative, line, entryLabel, quotes, quoteEn) {
  const body = entryBody(relative, line);
  for (const quote of quotes) if (!body.includes(norm(quote))) problems.push(`${id}: quote not in entry at ${relative}:${line}: ${quote.slice(0, 60)}`);
  const record = manifest.get(EXT + relative);
  if (!record) problems.push(`no manifest entry for ${relative}`);
  const isSad = relative === SAD;
  const entryNumber = (/\$+\s*(\d+)/.exec(linesOf(relative)[line - 1]) || [])[1];
  citations.push({
    id, work_id: isSad ? sadWork.id : mizWork.id, edition_id: isSad ? sadEdition.id : mizEdition.id,
    locator: `${isSad ? "Ibn Sa'd, al-Tabaqat al-Kabir" : 'Tahdhib al-Kamal'}, entry ${entryNumber} (${entryLabel}; OpenITI file line ${line})`,
    url: (isSad ? sadEdition : mizEdition).url, quote_ar: quotes.join(' … '), quote_en: quoteEn, review_state: 'candidate_only',
    source_file: EXT + relative, source_sha256: record?.sha256, local_path: EXT + relative, sha256: record?.sha256,
    source_span: { line, entry: Number(entryNumber) }, work: isSad ? sadWork : mizWork, edition: isSad ? sadEdition : mizEdition,
  });
}

cite('cit:h01:ibnsad-hasan', SAD, 66699, 'al-Hasan ibn Abi al-Hasan', [
  'وولد الحسن بالمدينة لسنتين بقيتا من خلافة عمر بن الخطاب',
  'الحسن شيخ البصرة وبكر فتاها',
  'كان الحسن على القضاء',
  'جامعا عالما عاليا رفيعا فقيها ثقة مأمونا عابدا ناسكا',
], 'Born in Medina two years before the end of Umar\'s caliphate; "al-Hasan is the shaykh of Basra"; "al-Hasan was in the judgeship"; a jurist, trustworthy, devout ascetic.');
cite('cit:h01:mizzi-hasan', MIZ, 33969, 'al-Hasan al-Basri', ['الحسن بن أبي الحسن', 'البصري، أبو سعيد، مولى زيد بن ثابت'],
  "Al-Hasan ibn Abi al-Hasan al-Basri, Abu Sa'id, mawla of Zayd ibn Thabit (variant reports name other patrons).");
cite('cit:h01:ibnsad-sirin', SAD, 67503, 'Muhammad ibn Sirin', [
  'ويكنى أبا بكر مولى أنس بن مالك',
  'قدمت الكوفة وأنا أريد أن أشتري البز. فأتيت محمد بن سيرين وهو يومئذ بالكوفة فساومته',
], 'Abu Bakr, mawla of Anas ibn Malik; a buyer came to Ibn Sirin to purchase cloth (bazz) and bargained with him.');
cite('cit:h01:mizzi-sirin', MIZ, 170653, 'Muhammad ibn Sirin al-Ansari', ['أبو بكر بن أبي عمرة البصري', 'مولى أنس بن مالك', 'روى عن: مولاه أنس بن مالك'],
  'Abu Bakr, al-Basri, mawla of Anas ibn Malik; transmitted from Anas and others.');
cite('cit:h01:ibnsad-zuhri', SAD, 49763, 'al-Zuhri', [
  'فنسبني القوم فقلت رجل من قريش من ساكني المدينة',
  'فجلست إلى سعيد وتركت عبد الله بن ثعلبة. وجالست عروة بن الزبير',
], "Al-Zuhri, a Qurashi resident of Medina, sat with Sa'id ibn al-Musayyab and Urwa ibn al-Zubayr until he became learned in fiqh.");
cite('cit:h01:ibnsad-malik', SAD, 52525, 'Malik ibn Anas', [
  'وكان مالك يأتي المسجد ويشهد الصلوات والجمعة والجنائز',
  'ويجلس في المسجد. ويحتج إليه أصحابه',
  'فصلى على مالك في موضع الجنائز',
  'ودفن بالبقيع',
], "Malik attended the mosque and sat in it with his companions resorting to him; he was buried at al-Baqi' (Medina).");
cite('cit:h01:ibnsad-sufyan', SAD, 62754, "Sufyan ibn Sa'id (al-Thawri)", [
  'وأجمعوا لنا على أنه توفي بالبصرة وهو مستخف في شعبان سنة إحدى وستين ومائة في خلافة المهدي',
], "Consensus that he died in Basra, in hiding, in Sha'ban 161 AH, in al-Mahdi's caliphate.");
cite('cit:h01:mizzi-sufyan', MIZ, 68710, "Sufyan ibn Sa'id al-Thawri", ['سفيان بن سعيد بن مسروق الثوري، أبو عبد الله الكوفي'],
  "Sufyan ibn Sa'id ibn Masruq al-Thawri, Abu Abdillah al-Kufi.");
if (problems.length) { console.log('PROBLEMS:\n' + problems.join('\n')); process.exit(1); }

const OLD = 'cit:h01:ibn-sad-tabaqat-v7';
const dropped = { narrator_affiliations: ['na:h01:malik:legal-school'], narrator_residences: ['nr:h01:sufyan-thawri:kufa:studied'], place_snapshots: ['ps:h01:baghdad:145ah-230ah'] };
const repoint = {
  'na:h01:hasan-basri:mawla': { citation_id: 'cit:h01:mizzi-hasan', note: "Al-Mizzi lists Zayd ibn Thabit first, with variant patrons; Ibn Sa'd instead says his parents were freed by al-Rabi' bint al-Nadr (aunt of Anas) of the Ansar." },
  'na:h01:hasan-basri:theology': { citation_id: 'cit:h01:ibnsad-hasan', label: "Devout ascetic scholar ('abid nasik), jurist", note: "Relabelled from 'Basran Ascetic / Anti-Qadari Preaching Circle': Ibn Sa'd states he was a devout ascetic jurist; the anti-Qadari claim is not in the file and was removed." },
  'na:h01:ibn-sirin:mawla': { citation_id: 'cit:h01:ibnsad-sirin', note: "Ibn Sa'd: mawla of Anas ibn Malik (kunya Abu Bakr)." },
  'na:h01:ibn-sirin:profession': { citation_id: 'cit:h01:ibnsad-sirin', label: 'Draper / Cloth Dealer (Bazzaz)', note: "Ibn Sa'd records a buyer bargaining with him for cloth (bazz); the anecdote places him in Kufa, so 'in Basra' was removed." },
  'na:h01:sufyan-thawri:legal-school': { citation_id: 'cit:h01:mizzi-sufyan', label: 'Kufan (al-Kufi) Hadith-Jurisprudence (Thawri)', note: "Al-Mizzi gives the nisba al-Kufi; Ibn Sa'd (see residence row) records he died in Basra." },
  'nr:h01:hasan-basri:medina:born': { citation_id: 'cit:h01:ibnsad-hasan' },
  'nr:h01:hasan-basri:basra:taught': { citation_id: 'cit:h01:ibnsad-hasan' },
  'nr:h01:hasan-basri:basra:qadi': { citation_id: 'cit:h01:ibnsad-hasan' },
  'nr:h01:ibn-sirin:basra:taught': { citation_id: 'cit:h01:mizzi-sirin' },
  'nr:h01:zuhri:medina:studied': { citation_id: 'cit:h01:ibnsad-zuhri' },
  'nr:h01:malik:medina:taught': { citation_id: 'cit:h01:ibnsad-malik' },
  'nr:h01:sufyan-thawri:basra:died': { citation_id: 'cit:h01:ibnsad-sufyan' },
  'ps:h01:basra:17ah-110ah': { citation_id: 'cit:h01:ibnsad-hasan', repointSourceFile: true },
};
const write = (name, rows) => writeFileSync(HERE + name + '.jsonl', rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
const stats = {};
for (const name of ['narrator_affiliations', 'narrator_residences', 'place_snapshots']) {
  const out = [];
  for (const row of readJsonl(name)) {
    if (dropped[name].includes(row.id)) continue;
    if (row.citation_id === OLD) {
      const fix = repoint[row.id];
      if (!fix) { problems.push(`unhandled row ${row.id}`); continue; }
      const { repointSourceFile, ...fields } = fix;
      Object.assign(row, fields);
      if (repointSourceFile) row.social_norms = { ...row.social_norms, source_file: EXT + SAD };
    }
    out.push(row);
  }
  write(name, out);
  stats[name] = out.length;
}
const keptCitations = readJsonl('citations').filter((citation) => citation.id !== OLD);
write('citations', [...keptCitations, ...citations]);
write('external_tradition_parallels', readJsonl('external_tradition_parallels'));
if (problems.length) { console.log('PROBLEMS:\n' + problems.join('\n')); process.exit(1); }
console.log({ ...stats, citations: keptCitations.length + citations.length });
