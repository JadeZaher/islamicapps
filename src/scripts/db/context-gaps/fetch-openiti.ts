/**
 * Fetches the OpenITI texts the gap-fill workers cite (geographers, regional histories, Ibadi corpus, Musannafs, adab,
 * fiscal and hisba works, canonical rijal) into datasets/sources/external/openiti/, streaming each file through
 * SHA-256, and appends one MANIFEST.jsonl row per file (URI, release, licence, OCR flag, author death date).
 * Selection: the `pri` version of each book matching WANTED in the 2025.1.9 metadata TSV. See ./AGENTS.md §Sources.
 *
 * Usage: npx tsx src/scripts/db/context-gaps/fetch-openiti.ts [--list]   (--list prints the selection only)
 */
import { createHash } from 'node:crypto';
import { appendFileSync, createReadStream, createWriteStream, existsSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { EXTERNAL_MANIFEST, REPO_ROOT, USER_AGENT } from './sources';

export const OPENITI_DIR = 'datasets/sources/external/openiti';
export const METADATA_TSV = `${OPENITI_DIR}/OpenITI_metadata_2025-1-9.tsv`;
const METADATA_URL = 'https://raw.githubusercontent.com/OpenITI/RELEASE/master/metadata/OpenITI_metadata_2025-1-9.tsv';
const RELEASE = 'OpenITI 2025.1.9 (Zenodo https://zenodo.org/records/17767721, concept DOI 10.5281/zenodo.3082463)';
const LICENSE = 'CC BY-NC-SA 4.0 (OpenITI); attribute OpenITI and the upstream library in the version id; non-commercial; share-alike';

/** Book-URI fragments (`<date><Author>.<Title>`) per scope, from .omc/research/context-sources-deepdive-2026-11-29.md and narrator-web-sources-2026-11-29.md. */
export const WANTED: Record<string, string[]> = {
  places: ['YaqutHamawi.MucjamBuldan', 'Hamdani.SifatJaziratCarab', 'Hamdani.Iklil', 'IbnMujawirDimashqi.TarikhMustabsir', 'Azraqi.AkhbarMakka',
    'Fakihi.AkhbarMakka', 'IbnShabba.TarikhMadina', 'Samhudi.WafaWafa', 'Bakri.MucjamMaIstacjam', 'Yacqubi.Buldan', 'IbnKhurdadhbih.MasalikWaMamalik',
    'Muqaddasi.AhsanTaqasim', 'Istakhri.MasalikWaMamalik', 'IbnHawqal.SuratArd', 'IshaqTabari.TarikhSanca'],
  history: ['Tabari.Tarikh', 'Baladhuri.FutuhBuldan', 'Baladhuri.AnsabAshraf', 'Yacqubi.Tarikh', 'IbnSacd.TabaqatKubra'],
  ibadi: ['RabicIbnHabibAzdi.JamicSahih', 'AbuGhanimKhurasani.MudawwanaKubra', 'AbuGhanimKhurasani.MudawwanaSughra', 'AbuHawariCumani.Diraya',
    'LawwabIbnSallam.BidIslam', 'Shammakhi.Siyar', 'Darjini.TabaqatMashayikh', 'Wisyani.Siyar', 'Salimi.TuhfatAcyan', 'Izkawi.KashfGhumma'],
  musannaf: ['CabdRazzaqSancani.Musannaf', 'IbnAbiShayba.Musannaf'],
  adab: ['Jahiz.Hayawan', 'Jahiz.Bukhala', 'Jahiz.BayanWaTabyin', 'IbnQutaybaDinawari.CuyunAkhbar', 'AbuFarajIsbahani.Aghani', 'IbnCabdRabbih.CiqdFarid'],
  fiscal: ['QasimIbnSallam.Amwal', 'AbuYusufYacqub.Kharaj', 'YahyaIbnAdam.Kharaj', 'QudamaIbnJacfar.Kharaj', 'AhkamSuq', 'SaqatiMaliqi.AdabHisba', 'IbnUkhuwwa.MacalimQurba', 'NihayatRutba'],
  rijal: ['Mizzi.TahdhibKamal', 'TahdhibTahdhib', 'TaqribTahdhib', 'Dhahabi.MizanIctidal', 'Dhahabi.SiyarAclamNubala', 'Najashi.Rijal', 'ShaykhTusi.Rijal', 'ShaykhTusi.Fihrist'],
};

/** Wrong-book traps: book URIs that match a fragment but are a different work. */
const EXCLUDE = [/Irbili\.KashfGhumma/, /TahdhibTahdhibKamal/i];

export interface MetadataRow { versionUri: string; book: string; date: number; author: string; title: string; ocr: boolean; status: string; chars: number; localPath: string; scope: string }

function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path).on('data', (chunk) => hash.update(chunk)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
  });
}

/** Streams `url` to `dest` (temp file, then rename). Returns false on HTTP 404. */
async function download(url: string, dest: string): Promise<boolean> {
  const response = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(300_000) });
  if (response.status === 404) return false;
  if (!response.ok || !response.body) throw new Error(`${url} -> HTTP ${response.status}`);
  const temp = `${dest}.part`;
  await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), createWriteStream(temp));
  renameSync(temp, dest);
  return true;
}

export function selectRows(tsv: string): MetadataRow[] {
  const [header, ...lines] = tsv.split(/\r?\n/).filter(Boolean);
  const cols = header.split('\t');
  const at = (name: string) => cols.indexOf(name);
  const rows = lines.map((line) => line.split('\t')).map((f) => ({
    versionUri: f[at('version_uri')], book: f[at('book')], date: Number(f[at('date')]), author: f[at('author_lat')], title: f[at('title_lat')],
    ocr: f[at('uncorrected_OCR')] === 'True', status: f[at('status')], chars: Number(f[at('char_length')]), localPath: f[at('local_path')], scope: '',
  }));
  const chosen: MetadataRow[] = [];
  for (const [scope, fragments] of Object.entries(WANTED)) {
    for (const fragment of fragments) {
      const hits = rows.filter((row) => row.status === 'pri' && row.book.includes(fragment) && !EXCLUDE.some((pattern) => pattern.test(row.book)));
      for (const hit of hits) if (!chosen.some((row) => row.versionUri === hit.versionUri)) chosen.push({ ...hit, scope });
    }
  }
  return chosen;
}

const repoFor = (date: number) => `${String(Math.ceil(date / 25) * 25).padStart(4, '0')}AH`;

async function main(): Promise<void> {
  const listOnly = process.argv.includes('--list');
  const manifestPath = join(REPO_ROOT, EXTERNAL_MANIFEST);
  const recorded = new Set(readFileSync(manifestPath, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => (JSON.parse(line) as { local_path: string }).local_path));
  const tsvPath = join(REPO_ROOT, METADATA_TSV);
  if (!existsSync(tsvPath)) await download(METADATA_URL, tsvPath);
  if (!recorded.has(METADATA_TSV)) {
    appendFileSync(manifestPath, `${JSON.stringify({ source_id: 'src:openiti:metadata-2025-1-9', repo: 'OpenITI/RELEASE', url: METADATA_URL, license: LICENSE,
      release: RELEASE, sha256: await sha256File(tsvPath), local_path: METADATA_TSV, fetched_at: new Date().toISOString() })}\n`);
  }
  const rows = selectRows(readFileSync(tsvPath, 'utf8'));
  const unmatched = Object.values(WANTED).flat().filter((fragment) => !rows.some((row) => row.book.includes(fragment)));
  for (const row of rows) console.log(`${row.scope}\t${row.versionUri}\t${row.chars}\tocr=${row.ocr}`);
  console.log(`selected ${rows.length}; fragments with no pri match: ${unmatched.join(', ') || 'none'}`);
  if (listOnly) return;
  for (const row of rows) {
    // A version already held anywhere (e.g. openiti-0742Mizzi.TahdhibKamal/) is reused, never downloaded twice.
    const held = [...recorded].find((path) => path.split('/').pop()!.startsWith(`${row.versionUri}.`));
    if (held) { console.log(`held ${row.versionUri} -> ${held}`); continue; }
    let saved: string | null = null;
    for (const extension of ['.mARkdown', '.completed', '.inProgress', '']) {
      const localPath = `${OPENITI_DIR}/${row.versionUri}${extension || '.txt'}`;
      if (recorded.has(localPath)) { saved = 'recorded'; break; }
      const url = `https://raw.githubusercontent.com/OpenITI/${repoFor(row.date)}/master/${row.localPath}${extension}`;
      if (!(await download(url, join(REPO_ROOT, localPath)))) continue;
      const sha256 = await sha256File(join(REPO_ROOT, localPath));
      appendFileSync(manifestPath, `${JSON.stringify({
        source_id: `src:openiti:${row.versionUri}`, repo: `OpenITI/${repoFor(row.date)}`, url, license: LICENSE, release: RELEASE, sha256, local_path: localPath,
        fetched_at: new Date().toISOString(), openiti_uri: row.versionUri, book: row.book, author: row.author, title: row.title,
        work_death_ah: row.date, ocr: row.ocr, scope: row.scope, bytes: statSync(join(REPO_ROOT, localPath)).size,
      })}\n`);
      saved = localPath;
      break;
    }
    console.log(saved ? `ok ${row.versionUri} -> ${saved}` : `MISSING ${row.versionUri} (no file in ${repoFor(row.date)})`);
    if (!saved) for (const temp of ['.mARkdown.part']) { const p = join(REPO_ROOT, OPENITI_DIR, row.versionUri + temp); if (existsSync(p)) unlinkSync(p); }
  }
}

if (process.argv[1] && /fetch-openiti\.ts$/.test(process.argv[1])) void main();
