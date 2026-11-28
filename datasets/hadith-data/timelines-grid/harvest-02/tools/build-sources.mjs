// Assembles harvest-02 source files into datasets/sources/external/** and appends MANIFEST.jsonl entries.
import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { parseTei } from './tei.mjs';

const ROOT = 'C:/Users/atooz/Programming/experiments/islamicapps/';
const EXTERNAL = ROOT + 'datasets/sources/external/';
const MANIFEST = EXTERNAL + 'MANIFEST.jsonl';
const NOW = new Date().toISOString();
const alreadyListed = new Set(readFileSync(MANIFEST, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line).source_id));
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

function emit({ source_id, repo, file, url, license, title, body }) {
  if (alreadyListed.has(source_id)) { console.log('skip(listed)', source_id); return; }
  const directory = EXTERNAL + repo + '/';
  mkdirSync(directory, { recursive: true });
  const text = `# SOURCE_ID: ${source_id}\n# REPO: ${repo}\n# TITLE: ${title}\n# URL: ${url}\n# LICENSE: ${license}\n# FETCHED_AT: ${NOW}\n---\n${body}\n`;
  writeFileSync(directory + file, text);
  const record = { source_id, repo, url, license, sha256: sha256(Buffer.from(text)), local_path: `datasets/sources/external/${repo}/${file}`, fetched_at: NOW };
  appendFileSync(MANIFEST, JSON.stringify(record) + '\n');
  console.log('added', source_id, text.length);
}

function wikisourceBody(name) {
  const text = readFileSync('ws/' + name, 'utf8');
  return text.slice(text.indexOf('\n---\n') + 5).trim();
}

const HITTI_LICENSE = 'Public Domain (Philip K. Hitti translation, 1916, via Wikisource)';
const hittiChapters = [
  ['baladhuri-origins-p1-ch1-madinah', 'Part_1_Chapter_1', 'Part_1/Chapter_1', 'Al-Baladhuri, Futuh al-Buldan (Hitti trans.), Part I Arabia, Ch. I: Al-Madinah'],
  ['baladhuri-origins-p1-ch9-floods-makkah', 'Part_1_Chapter_9', 'Part_1/Chapter_9', 'Al-Baladhuri, Futuh al-Buldan (Hitti trans.), Part I Arabia, Ch. IX: The Floods in Makkah'],
  ['baladhuri-origins-p1-ch15-yaman', 'Part_1_Chapter_15', 'Part_1/Chapter_15', 'Al-Baladhuri, Futuh al-Buldan (Hitti trans.), Part I Arabia, Ch. XV: Al-Yaman'],
  ['baladhuri-origins-p2-ch8-damascus', 'Part_2_Chapter_8', 'Part_2/Chapter_8', 'Al-Baladhuri, Futuh al-Buldan (Hitti trans.), Part II Syria, Ch. VIII: The Conquest of Damascus and its Province'],
  ['baladhuri-origins-p2-ch11-palestine', 'Part_2_Chapter_11', 'Part_2/Chapter_11', 'Al-Baladhuri, Futuh al-Buldan (Hitti trans.), Part II Syria, Ch. XI: Palestine'],
  ['baladhuri-origins-p5-ch1-egypt', 'Part_5_Chapter_1', 'Part_5/Chapter_1', 'Al-Baladhuri, Futuh al-Buldan (Hitti trans.), Part V Northern Africa, Ch. I: The Conquest of Egypt and al-Maghrib'],
  ['baladhuri-origins-p5-ch2-alexandria', 'Part_5_Chapter_2', 'Part_5/Chapter_2', 'Al-Baladhuri, Futuh al-Buldan (Hitti trans.), Part V Northern Africa, Ch. II: The Conquest of Alexandria'],
  ['baladhuri-origins-p9-ch1-sawad', 'Part_9_Chapter_1', 'Part_9/Chapter_1', 'Al-Baladhuri, Futuh al-Buldan (Hitti trans.), Part IX Al-Iraq and Persia, Ch. I: The Conquest of as-Sawad'],
  ['baladhuri-origins-p9-ch6-madain', 'Part_9_Chapter_6', 'Part_9/Chapter_6', 'Al-Baladhuri, Futuh al-Buldan (Hitti trans.), Part IX Al-Iraq and Persia, Ch. VI: The Conquest of al-Madain'],
];
for (const [slug, cacheKey, pagePath, title] of hittiChapters) {
  emit({
    source_id: 'src:wikisource:' + slug, repo: 'wikisource', file: slug + '.txt',
    url: 'https://en.wikisource.org/wiki/The_Origins_of_the_Islamic_State/' + pagePath.replace('_', ' ').replace(/ /g, '_'),
    license: HITTI_LICENSE, title,
    body: wikisourceBody('en__The_Origins_of_the_Islamic_State_' + cacheKey + '.txt'),
  });
}
emit({
  source_id: 'src:wikisource:procopius-wars-book-1', repo: 'wikisource', file: 'procopius-wars-book-1.txt',
  url: 'https://en.wikisource.org/wiki/History_of_the_Wars/Book_I',
  license: 'Public Domain (H. B. Dewing translation, 1914, via Wikisource)',
  title: 'Procopius, History of the Wars, Book I (Persian War)',
  body: wikisourceBody('en__History_of_the_Wars_Book_I.txt'),
});
emit({
  source_id: 'src:wikisource:muallaqah-tarafa', repo: 'wikisource', file: 'muallaqah-tarafa.txt',
  url: 'https://ar.wikisource.org/wiki/' + encodeURIComponent('معلقة_طرفة_بن_العبد'),
  license: 'Public Domain (Pre-Islamic Arabic poetry via Arabic Wikisource)',
  title: "Mu'allaqah of Tarafa ibn al-'Abd",
  body: wikisourceBody('ar__معلقة_طرفة_بن_العبد.txt'),
});

const PERSEUS_LICENSE = 'CC BY-SA 4.0 (Perseus Digital Library, Tufts University; canonical-greekLit)';
function perseusText(file, keep) {
  const sections = parseTei(readFileSync('pe/' + file, 'utf8'));
  const lines = [];
  for (const [key, value] of sections) if (!keep || keep(key)) lines.push(`[${key}] ${value.trim()}`);
  return lines.join('\n');
}
emit({
  source_id: 'src:perseus:xenophon-economics', repo: 'perseus', file: 'xenophon-economics-marchant.txt',
  url: 'https://raw.githubusercontent.com/PerseusDL/canonical-greekLit/master/data/tlg0032/tlg003/tlg0032.tlg003.perseus-eng2.xml',
  license: PERSEUS_LICENSE, title: 'Xenophon, Economics (Oeconomicus), E. C. Marchant trans. (full text; TEI flattened to [chapter.section] lines)',
  body: perseusText('xen-econ.xml'),
});
emit({
  source_id: 'src:perseus:herodotus-histories-excerpt', repo: 'perseus', file: 'herodotus-1-192-200-3-107-113-godley.txt',
  url: 'https://raw.githubusercontent.com/PerseusDL/canonical-greekLit/master/data/tlg0016/tlg001/tlg0016.tlg001.perseus-eng2.xml',
  license: PERSEUS_LICENSE, title: 'Herodotus, Histories, A. D. Godley trans. (excerpt: 1.192-1.200 Babylonia; 3.107-3.113 Arabia)',
  body: perseusText('hdt.xml', (key) => /^1\.(19[2-9]|200)(\.|$)/.test(key) || /^3\.(10[7-9]|11[0-3])(\.|$)/.test(key)),
});

emit({
  source_id: 'src:etcsl:t-1-7-1-marriage-of-martu', repo: 'etcsl', file: 't-1-7-1-marriage-of-martu.txt',
  url: 'https://etcsl.orinst.ox.ac.uk/section1/tr171.htm',
  license: 'Open Academic Commons (ETCSL, University of Oxford)', title: 'The Marriage of Martu (ETCSL t.1.7.1)',
  body: execFileSync('python', ['-I', 'etcsl_text.py', 'et/tr171.htm'], { encoding: 'utf8' }).trim(),
});

function sefariaBody(name) {
  const data = JSON.parse(readFileSync('sf/' + name + '.json', 'utf8'));
  const strip = (s) => s.replace(/<[^>]+>/g, '').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const verses = Array.isArray(data.text) ? data.text : [data.text];
  return { data, body: `=== ${data.versionTitle} (${data.license}) ===\n` + verses.map((v, i) => `${i + 1}. ${strip(Array.isArray(v) ? v.join(' ') : v)}`).join('\n') };
}
const sefariaTexts = [
  ['Mishnah_Kiddushin.1', 'mishnah-kiddushin-1', 'Mishnah Kiddushin 1 (betrothal)'],
  ['Mishnah_Ketubot.5', 'mishnah-ketubot-5', 'Mishnah Ketubot 5 (marriage contract, wife duties)'],
  ['Mishnah_Peah.1', 'mishnah-peah-1', 'Mishnah Peah 1 (field corners for the poor)'],
  ['Mishnah_Peah.8', 'mishnah-peah-8', 'Mishnah Peah 8 (gleanings)'],
  ['Mishnah_Taanit.3', 'mishnah-taanit-3', 'Mishnah Taanit 3 (public fasts for rain)'],
  ['Genesis.41', 'genesis-41-jps1917', 'Genesis 41 (Joseph; seven years of plenty and famine; JPS 1917)'],
];
for (const [name, slug, title] of sefariaTexts) {
  const { data, body } = sefariaBody(name);
  emit({ source_id: 'src:sefaria:' + slug, repo: 'sefaria', file: slug + '.txt', url: 'https://www.sefaria.org/' + name, license: `${data.license} (Sefaria; ${data.versionTitle})`, title, body });
}

function listLocal(source_id, relativePath, url, title) {
  if (alreadyListed.has(source_id)) { console.log('skip(listed)', source_id); return; }
  const bytes = readFileSync(ROOT + relativePath);
  appendFileSync(MANIFEST, JSON.stringify({
    source_id, repo: 'openiti', url, license: 'CC BY-NC-SA 4.0 (OpenITI corpus release 2025.1.9)',
    sha256: sha256(bytes), local_path: relativePath, fetched_at: '2026-11-21T00:00:00.000Z',
    note: `Fetched 2026-11-21 for the chain-reconciliation/history lanes; manifest entry added by harvest-02 (${title}).`,
  }) + '\n');
  console.log('listed local', source_id);
}
listLocal('src:openiti:0742mizzi-tahdhib-al-kamal', 'datasets/sources/external/openiti-0742Mizzi.TahdhibKamal/0742Mizzi.TahdhibKamal.Shamela0003722-ara1.mARkdown',
  'https://raw.githubusercontent.com/OpenITI/0750AH/3a235a291ba442ce3795048254675dc0a2361f52/data/0742Mizzi/0742Mizzi.TahdhibKamal/0742Mizzi.TahdhibKamal.Shamela0003722-ara1.mARkdown', 'al-Mizzi, Tahdhib al-Kamal');
listLocal('src:openiti:0240khalifa-ibn-khayyat-tarikh', 'datasets/sources/external/openiti-0240KhalifaIbnKhayyat.Tarikh/0240IbnKhayyatCusfuri.Tarikh.JK000412-ara1.completed',
  'https://raw.githubusercontent.com/OpenITI/0250AH/0cc00c0646c81988c75a3815fe6d9a5fa65ce592/data/0240IbnKhayyatCusfuri/0240IbnKhayyatCusfuri.Tarikh/0240IbnKhayyatCusfuri.Tarikh.JK000412-ara1.completed', 'Khalifa ibn Khayyat, Tarikh');
