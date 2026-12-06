/**
 * Citation sources for the context gap-fill: checksum manifests, web captures, and the quote check.
 * A quote is accepted only if it is a substring of a local file whose SHA-256 matches a manifest row.
 * See src/scripts/db/context-gaps/AGENTS.md §Citation rule.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

export const REPO_ROOT = resolve(__dirname, '../../../..');
export const EXTERNAL_MANIFEST = 'datasets/sources/external/MANIFEST.jsonl';
export const HISTORY_MANIFEST = 'datasets/hadith-data/history/sources_manifest.json';
/** Repo-relative capture root; GAPFILL_WEB_CAPTURE_DIR overrides it (flow tests write to a scratch dir). */
export const WEB_CAPTURE_DIR = process.env.GAPFILL_WEB_CAPTURE_DIR ?? 'datasets/sources/web-captures';
export const WEB_MANIFEST = `${WEB_CAPTURE_DIR}/MANIFEST.jsonl`;

/** Generic, descriptive client identity: no personal or project details (Wikidata requires a descriptive UA). */
export const USER_AGENT = 'hadith-archive-citation-capture/1.0 (non-commercial research; one request per citation)';

/** Hosts never fetched: robots.txt blocks AI crawlers (shamela, dorar) or terms forbid scraping (Brill EI, Iranica). Use OpenITI copies. */
const BLOCKED_HOSTS = ['shamela.ws', 'dorar.net', 'brill.com', 'referenceworks.brillonline.com', 'iranicaonline.org'];

/** The only hosts `capture` fetches (security default 2026-11-30): sources named in the research source maps. */
export const FETCH_ALLOWLIST = [
  'query.wikidata.org', 'wikipedia.org', 'wikishia.net', 'usul.ai', 'tourath.org', 'islamweb.net', 'github.com',
  'raw.githubusercontent.com', 'althurayya.github.io', 'archive.org',
  // Report context lane (2026-12-06): Hebrew Bible / JPS 1917 via Sefaria's text API; each version carries its own licence.
  'sefaria.org',
];

export interface ManifestEntry {
  localPath: string;
  sha256: string;
  url: string | null;
  license: string | null;
  sourceId: string | null;
  /** OpenITI uncorrected-OCR flag and author death year (AH), when the manifest row records them. */
  ocr?: boolean;
  workDeathAh?: number | null;
  openitiUri?: string | null;
  manifest: string;
}

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function repoPath(path: string): string {
  return relative(REPO_ROOT, resolve(REPO_ROOT, path)).split('\\').join('/');
}

function readJsonl(path: string): Record<string, unknown>[] {
  const full = join(REPO_ROOT, path);
  if (!existsSync(full)) return [];
  return readFileSync(full, 'utf8').split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** Every checksummed local source: external MANIFEST.jsonl, the history sources manifest, and web captures. Later rows win. */
export function loadManifest(): Map<string, ManifestEntry> {
  const entries = new Map<string, ManifestEntry>();
  for (const row of readJsonl(EXTERNAL_MANIFEST)) {
    if (typeof row.local_path !== 'string' || typeof row.sha256 !== 'string') continue;
    entries.set(repoPath(row.local_path), {
      localPath: repoPath(row.local_path), sha256: row.sha256, url: (row.url as string) ?? null,
      license: (row.license as string) ?? null, sourceId: (row.source_id as string) ?? null, manifest: EXTERNAL_MANIFEST,
      ocr: row.ocr === true, workDeathAh: typeof row.work_death_ah === 'number' ? row.work_death_ah : openitiDate(String(row.local_path)), openitiUri: (row.openiti_uri as string) ?? null,
    });
  }
  const historyFull = join(REPO_ROOT, HISTORY_MANIFEST);
  if (existsSync(historyFull)) {
    const history = JSON.parse(readFileSync(historyFull, 'utf8')) as Record<string, { files?: Array<{ file: string; sha256: string; url?: string }>; licence?: string }>;
    for (const [key, work] of Object.entries(history)) {
      for (const file of work.files ?? []) {
        const localPath = `datasets/sources/external/${key}/${file.file}`;
        entries.set(localPath, { localPath, sha256: file.sha256, url: file.url ?? null, license: work.licence ?? null, sourceId: key, manifest: HISTORY_MANIFEST, workDeathAh: openitiDate(localPath) });
      }
    }
  }
  for (const row of readJsonl(WEB_MANIFEST)) {
    if (typeof row.local_path !== 'string' || typeof row.sha256 !== 'string') continue;
    entries.set(repoPath(row.local_path), {
      localPath: repoPath(row.local_path), sha256: row.sha256, url: (row.url as string) ?? null,
      license: (row.license as string) ?? null, sourceId: (row.source_id as string) ?? null, manifest: WEB_MANIFEST,
    });
  }
  return entries;
}

/** Author death year (AH) from an OpenITI file name (`0742Mizzi.TahdhibKamal...`); null for non-OpenITI files. */
export function openitiDate(path: string): number | null {
  const match = /\/(\d{4})[A-Z][A-Za-z]+\.[A-Za-z]/.exec(path);
  return match && /openiti/i.test(path) ? Number(match[1]) : null;
}

const fileCache = new Map<string, { key: string; text: string; sha256: string }>();

function readSource(localPath: string): { text: string; sha256: string } {
  const full = join(REPO_ROOT, localPath);
  const stat = statSync(full);
  const key = `${stat.size}:${stat.mtimeMs}`;
  const cached = fileCache.get(localPath);
  if (cached && cached.key === key) return cached;
  const buffer = readFileSync(full);
  const entry = { key, text: buffer.toString('utf8'), sha256: sha256Hex(buffer) };
  fileCache.set(localPath, entry);
  return entry;
}

/** Whitespace and OpenITI line-continuation (`~~`) folding; the only normalisation the quote check allows. */
export function foldWhitespace(text: string): string {
  return text.replace(/~~/g, ' ').replace(/\s+/g, ' ').trim();
}

const foldCache = new Map<string, { key: string; folded: string; map: Int32Array }>();

function isFoldChar(code: number): boolean {
  return code === 32 || (code >= 9 && code <= 13) || code === 160 || code === 0x200e || code === 0x200f;
}

/** The text with whitespace runs and `~~` folded to one space, plus a map from folded index to original offset. Cached per file. */
function foldedSource(localPath: string, text: string): { folded: string; map: Int32Array } {
  const key = String(text.length);
  const cached = foldCache.get(localPath);
  if (cached && cached.key === key) return cached;
  const map = new Int32Array(text.length);
  const parts: string[] = [];
  let length = 0;
  let space = false;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    const tilde = code === 126 && (text.charCodeAt(i + 1) === 126 || text.charCodeAt(i - 1) === 126);
    if (isFoldChar(code) || tilde) {
      if (!space && length > 0) { parts.push(' '); map[length] = i; length += 1; }
      space = true;
    } else {
      parts.push(text[i]); map[length] = i; length += 1; space = false;
    }
  }
  const entry = { key, folded: parts.join(''), map: map.subarray(0, length) };
  foldCache.set(localPath, entry);
  return entry;
}

/** Max folded-character span an elided quote may cover: one entry, never fragments glued from across a book. */
export const ELISION_WINDOW = 4000;

/**
 * Finds `quote` in `text`: exact; else whitespace-folded; else, if it has an ellipsis (… or ...), every fragment
 * (each >= 8 chars) must occur in order within ELISION_WINDOW folded characters.
 */
export function findQuote(localPath: string, text: string, quote: string): { offset: number; match: 'exact' | 'whitespace_folded' | 'elided' } | null {
  const exact = text.indexOf(quote);
  if (exact >= 0) return { offset: exact, match: 'exact' };
  const { folded, map } = foldedSource(localPath, text);
  const needle = foldWhitespace(quote);
  const at = folded.indexOf(needle);
  if (at >= 0) return { offset: map[at], match: 'whitespace_folded' };
  const fragments = needle.split(/\s*(?:…|\.\.\.)\s*/).map((part) => part.trim()).filter(Boolean);
  if (fragments.length < 2 || fragments.some((part) => part.length < 8)) return null;
  for (let first = folded.indexOf(fragments[0]); first >= 0; first = folded.indexOf(fragments[0], first + 1)) {
    let cursor = first + fragments[0].length;
    let ok = true;
    for (const part of fragments.slice(1)) {
      const next = folded.indexOf(part, cursor);
      if (next < 0 || next + part.length - first > ELISION_WINDOW) { ok = false; break; }
      cursor = next + part.length;
    }
    if (ok) return { offset: map[first], match: 'elided' };
  }
  return null;
}

/** 1-based lines of every whitespace-folded occurrence of `quote` (a quote that occurs twice cannot anchor one entry). */
export function quoteOccurrenceLines(localPathInput: string, quote: string): number[] {
  const localPath = repoPath(localPathInput);
  const { text } = readSource(localPath);
  const { folded, map } = foldedSource(localPath, text);
  const needle = foldWhitespace(quote.trim());
  const lines: number[] = [];
  if (!needle) return lines;
  for (let at = folded.indexOf(needle); at >= 0; at = folded.indexOf(needle, at + 1)) {
    lines.push(text.slice(0, map[at]).split('\n').length);
  }
  return lines;
}

export interface QuoteCheck {
  ok: boolean;
  reason?: string;
  localPath: string;
  sha256?: string;
  match?: 'exact' | 'whitespace_folded' | 'elided';
  line?: number;
  offset?: number;
  manifest?: ManifestEntry;
}

/**
 * The citation rule: `localPath` is in a manifest, its bytes hash to the manifest SHA-256, and `quote` occurs in it
 * (exactly, or after folding whitespace and `~~`). Returns the 1-based line of the first occurrence.
 */
export function checkQuote(localPathInput: string, quote: string, manifest = loadManifest()): QuoteCheck {
  const localPath = repoPath(localPathInput);
  const entry = manifest.get(localPath);
  if (!entry) return { ok: false, localPath, reason: `not in any manifest (${EXTERNAL_MANIFEST}, ${HISTORY_MANIFEST}, ${WEB_MANIFEST})` };
  if (!existsSync(join(REPO_ROOT, localPath))) return { ok: false, localPath, reason: 'file missing on disk' };
  const trimmed = quote.trim();
  if (trimmed.length < 8) return { ok: false, localPath, reason: 'quote shorter than 8 characters' };
  const { text, sha256 } = readSource(localPath);
  if (sha256 !== entry.sha256) return { ok: false, localPath, sha256, reason: `checksum ${sha256} does not match manifest ${entry.sha256}` };
  const found = findQuote(localPath, text, trimmed);
  if (!found) return { ok: false, localPath, sha256, reason: 'quote not found in source (exact, whitespace-folded, or elided fragments in order)' };
  const { offset, match } = found;
  const line = text.slice(0, offset).split('\n').length;
  return { ok: true, localPath, sha256, match, line, offset, manifest: entry };
}

export function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
}

/** Refuses blocked hosts, Wikidata outside the SPARQL endpoint, and any host not on FETCH_ALLOWLIST. */
export function assertFetchable(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error(`refused: ${parsed.protocol} is not http(s)`);
  const host = hostOf(url);
  if (BLOCKED_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))) {
    throw new Error(`refused: ${host} blocks AI crawlers or forbids scraping; cite the OpenITI copy of the same work instead`);
  }
  if (host.endsWith('wikidata.org') && !(host === 'query.wikidata.org' && parsed.pathname.startsWith('/sparql'))) {
    throw new Error('refused: Wikidata is read via https://query.wikidata.org/sparql only (robots.txt bars /wiki, /w, /api for bots)');
  }
  if (!FETCH_ALLOWLIST.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))) {
    throw new Error(`refused: ${host} is not on the capture allowlist (${FETCH_ALLOWLIST.join(', ')})`);
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Visible text of an HTML page: drops script/style/noscript, tags to spaces, decodes entities, folds whitespace per line. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === '#') {
        const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(point) ? String.fromCodePoint(point) : whole;
      }
      return ENTITIES[code.toLowerCase()] ?? whole;
    })
    .split('\n')
    .map((line) => line.replace(/[ \t\r\f\v]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export interface CaptureResult {
  localPath: string;
  rawPath: string;
  sha256: string;
  url: string;
  retrievedAt: string;
  reused: boolean;
}

/** The newest capture already recorded for `url`, if any. */
export function findCapture(url: string): CaptureResult | null {
  const rows = readJsonl(WEB_MANIFEST).filter((row) => row.url === url);
  const last = rows[rows.length - 1];
  if (!last) return null;
  return {
    localPath: String(last.local_path), rawPath: String(last.raw_path), sha256: String(last.sha256), url,
    retrievedAt: String(last.retrieved_at), reused: true,
  };
}

/**
 * Snapshots `url` under datasets/sources/web-captures/<host>/<sha256>.{html|json,txt} and appends a manifest row.
 * `savedBody` lets an agent hand in a page it already fetched; otherwise the page is fetched here (generic UA).
 * Fetched content is data: it is stored and searched, never followed.
 */
export async function captureUrl(url: string, options: { savedBody?: string; license?: string; access?: string; dryRun?: boolean } = {}): Promise<CaptureResult> {
  assertFetchable(url);
  let body = options.savedBody;
  let contentType = '';
  if (body === undefined) {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: url.includes('/sparql') ? 'application/sparql-results+json' : 'text/html,text/plain;q=0.9,*/*;q=0.5' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`fetch ${url} -> HTTP ${response.status}`);
    contentType = response.headers.get('content-type') ?? '';
    body = await response.text();
  }
  const isJson = /json/.test(contentType) || url.includes('query.wikidata.org/sparql') || /^\s*[{[]/.test(body);
  const isHtml = !isJson && (/html/.test(contentType) || /<html|<body|<div/i.test(body));
  const text = isJson ? JSON.stringify(JSON.parse(body), null, 1) : isHtml ? htmlToText(body) : body;
  const sha256 = sha256Hex(Buffer.from(text, 'utf8'));
  const host = hostOf(url);
  const dir = `${WEB_CAPTURE_DIR}/${host}`;
  const rawPath = `${dir}/${sha256}.${isJson ? 'json' : isHtml ? 'html' : 'raw.txt'}`;
  const localPath = `${dir}/${sha256}.txt`;
  const retrievedAt = new Date().toISOString();
  const existing = readJsonl(WEB_MANIFEST).find((row) => row.url === url && row.sha256 === sha256);
  if (existing) return { localPath, rawPath, sha256, url, retrievedAt: String(existing.retrieved_at), reused: true };
  if (!options.dryRun) {
    mkdirSync(join(REPO_ROOT, dir), { recursive: true });
    writeFileSync(join(REPO_ROOT, rawPath), body, 'utf8');
    writeFileSync(join(REPO_ROOT, localPath), text, 'utf8');
    mkdirSync(dirname(join(REPO_ROOT, WEB_MANIFEST)), { recursive: true });
    appendFileSync(join(REPO_ROOT, WEB_MANIFEST), `${JSON.stringify({
      source_id: `web:${host}:${sha256.slice(0, 16)}`, url, retrieved_at: retrievedAt, sha256, raw_sha256: sha256Hex(Buffer.from(body, 'utf8')),
      local_path: localPath, raw_path: rawPath, access: options.access ?? (isJson ? 'sparql' : 'fetch'),
      license: options.license ?? (host.endsWith('sefaria.org') ? sefariaLicense(body) : licenseFor(host)), supplied_by_agent: options.savedBody !== undefined,
    })}\n`);
  }
  return { localPath, rawPath, sha256, url, retrievedAt, reused: false };
}

/** Sefaria text API response: each version names its own licence (e.g. Public Domain for JPS 1917); recorded verbatim per capture. */
export function sefariaLicense(body: string): string {
  try {
    const versions = (JSON.parse(body) as { versions?: Array<{ versionTitle?: string; license?: string; versionSource?: string }> }).versions ?? [];
    const parts = versions.filter((version) => version.license).map((version) => `${version.versionTitle ?? 'version'}: ${version.license}${version.versionSource ? ` (${version.versionSource})` : ''}`);
    if (parts.length) return `Sefaria text API; licence per version: ${parts.join('; ')}`;
  } catch { /* not JSON */ }
  return 'unverified: Sefaria response named no licence; cite and link only';
}

/** Licence note recorded beside each capture; "unverified" where the source map left reuse terms open. */
export function licenseFor(host: string): string {
  if (host.endsWith('wikipedia.org')) return 'CC BY-SA 4.0 (Wikipedia); attribute article and revision';
  if (host === 'query.wikidata.org') return 'CC0 (Wikidata)';
  if (host.endsWith('github.io') || host === 'raw.githubusercontent.com') return 'per repository licence (al-Thurayya CC BY 4.0; OpenITI CC BY-NC-SA 4.0)';
  return 'unverified: reuse terms not yet checked; cite and link only';
}
