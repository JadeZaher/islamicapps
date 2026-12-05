/**
 * Deterministic (no LLM) link of lexicon birth/death place TEXT to gazetteer locations for public narrators that have
 * no narrator_locations link and no residence (audit bucket 6). Writes narrator_locations rows (relation born|died,
 * citation_id NULL: the lexicon is a database record, not a quotable manifest file, so the public gate stays closed)
 * and one context_gap_writes ledger row each naming the lexicon profile, field, raw text and rule. See AGENTS.md §Lexicon place links.
 *
 * Usage: node node_modules/tsx/dist/cli.mjs src/scripts/db/context-gaps/link-lexicon-places.ts --database production --confirm-production [--apply]
 * Default is a dry run (nothing written).
 */
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { connectionOptions } from '../../../db/connection-options';
import { resolveTargetDatabase } from '../../../db/target-database';

const RUN_ID = 'lexicon-place-link-2026-12-05';
const AGENT_ID = 'deterministic-string-match';
const ACTOR = `agent:${RUN_ID}:${AGENT_ID}`;

/** Normalised place key -> gazetteer location id (verified present 2026-12-05). */
export const LOCATION_IDS: Record<string, string> = {
  hijaz: 'location:gf:hijaz', makkah: 'location:8c2cadf547f5c2c2da5f2334', medina: 'location:f1cf53e5ddd948218f92d753',
  taif: 'location:c26acde35743d04ef6db9c56', kufa: 'location:fee1eff9ad53e5a099ac7b6b', basra: 'location:77bc3893c0fbc9c2d2a95ce2',
  baghdad: 'location:9bb1b4e64dcb6d3b2c826092', damascus: 'location:47fd1aa4dd74a0bcc89a7b41', homs: 'location:gf:homs',
  raqqa: 'location:gf:raqqa', sham: 'location:proposed:al-sham', yemen: 'location:proposed:yemen', egypt: 'location:proposed:egypt-misr',
  wasit: 'location:proposed:wasit', bahrain: 'location:gf:bahrain', mosul: 'location:gf:mosul', fustat: 'location:38f1b85bbbeda33223e5a38c',
  cairo: 'location:0195eaabc6f507ba8fd5acb0',
};

/** Spelling variants -> place key. `iraq` has no gazetteer row: it only qualifies a city and never links by itself. */
const ALIASES: Record<string, string> = {
  medina: 'medina', medinah: 'medina', madinah: 'medina', madina: 'medina', medianh: 'medina', 'al-madina': 'medina',
  makkah: 'makkah', mecca: 'makkah', makka: 'makkah', "ta'if": 'taif', "al-ta'if": 'taif', taif: 'taif',
  kufa: 'kufa', kufah: 'kufa', basra: 'basra', basrah: 'basra', baghdad: 'baghdad',
  damascus: 'damascus', damasus: 'damascus', hims: 'homs', homs: 'homs', raqqa: 'raqqa', 'al-raqqa': 'raqqa',
  syria: 'sham', yemen: 'yemen', yeman: 'yemen', egypt: 'egypt', hijaz: 'hijaz', wasit: 'wasit', bahrain: 'bahrain', mosul: 'mosul',
  fustat: 'fustat', cairo: 'cairo', iraq: 'iraq',
};

/** Containment: child -> broader place. A string naming a place and its container resolves to the child. */
const PARENT: Record<string, string> = {
  makkah: 'hijaz', medina: 'hijaz', taif: 'hijaz', damascus: 'sham', homs: 'sham', raqqa: 'sham',
  kufa: 'iraq', basra: 'iraq', baghdad: 'iraq', wasit: 'iraq', mosul: 'iraq', fustat: 'egypt', cairo: 'egypt',
};

/** Battle/locality tokens that are known to lie inside the listed places; any other unknown token rejects the string. */
const SITES: Record<string, string[]> = {
  uhud: ['hijaz', 'medina'], badr: ['hijaz'], khaybar: ['hijaz'], hunain: ['hijaz'], qurayza: ['hijaz', 'medina'], khandaq: ['hijaz', 'medina'],
  'al-harrah': ['hijaz', 'medina'], 'al-harra': ['hijaz', 'medina'], harrah: ['hijaz', 'medina'], harra: ['hijaz', 'medina'], 'l-harra': ['hijaz', 'medina'],
  yarmouk: ['sham'], ajanadin: ['sham'], ajnadin: ['sham'], "mu'ta": ['sham'], "mau'ta": ['sham'],
};

const NOISE = /^(est\.?|\.est|approx|about|\d+(st|nd|rd|th)?(\s+\S+)*|(\S+\s+)?\d+|(muharram|safar|rabi'?\s*(awwal|al-awwal|thani)|jumada.*|rajab|sha'?ban|ramadan|shawwal|dhu.*)(\s+\d+)?)$/;

const depth = (key: string): number => (PARENT[key] ? 1 + depth(PARENT[key]) : 0);

/** Resolves one comma-list ("damascus, syria", "hijaz, uhud") to a single place key, or a reason it cannot. */
function resolveList(text: string): { key: string } | { reason: string } {
  const places = new Set<string>();
  const sites: string[] = [];
  for (const raw of text.split(',')) {
    const part = raw.trim();
    if (!part || NOISE.test(part)) continue;
    if (ALIASES[part]) places.add(ALIASES[part]);
    else if (SITES[part]) sites.push(part);
    else return { reason: `unknown token "${part}"` };
  }
  if (places.size === 0) return { reason: 'no gazetteer place' };
  const finest = [...places].sort((a, b) => depth(b) - depth(a))[0];
  for (const place of places) {
    let cursor: string | undefined = finest;
    while (cursor && cursor !== place) cursor = PARENT[cursor];
    if (cursor !== place) return { reason: `conflicting places ${[...places].join('+')}` };
  }
  for (const site of sites) if (!SITES[site].includes(finest) && !SITES[site].includes(PARENT[finest] ?? '')) return { reason: `site "${site}" not inside ${finest}` };
  if (finest === 'iraq') return { reason: 'iraq alone has no gazetteer row' };
  return { key: finest };
}

/** Resolves a lexicon place string; alternatives ("a/b", "a or b") must agree or nest, else the string is skipped. */
export function resolveLexiconPlace(raw: string): { key: string; locationId: string } | { reason: string } {
  const text = raw.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!text || text === 'na' || text === 'est.,') return { reason: 'placeholder or empty' };
  const keys: string[] = [];
  for (const alternative of text.split(/\s*\/\s*|\s+or\s+/)) {
    const result = resolveList(alternative);
    if ('reason' in result) return result;
    keys.push(result.key);
  }
  const finest = [...keys].sort((a, b) => depth(b) - depth(a))[0];
  for (const key of keys) {
    let cursor: string | undefined = finest;
    while (cursor && cursor !== key) cursor = PARENT[cursor];
    if (cursor !== key) return { reason: `alternatives disagree ${keys.join('|')}` };
  }
  return { key: finest, locationId: LOCATION_IDS[finest] };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const apply = argv.includes('--apply');
  const target = resolveTargetDatabase(argv, { required: true });
  const db = postgres(target.url, { ...connectionOptions(target.url, 1), onnotice: () => {} });
  const linked: Record<string, number> = {};
  const skipped: Record<string, number> = {};
  let total = 0;
  const narratorsTouched = new Set<string>();
  try {
    await db.begin(async (tx) => {
      const missing = await tx`select id from unnest(${Object.values(LOCATION_IDS)}::text[]) id where not exists (select 1 from locations l where l.id = id and l.retired_at is null)`;
      if (missing.length) throw new Error(`missing locations: ${missing.map((row) => row.id).join(', ')}`);
      const profiles = await tx`
        select p.narrator_id, p.birth_place, p.death_place, p.bundle_id, p.raw_profile_sha256, p.source_locator
        from narrator_lexicon_profiles p join narrators n on n.id = p.narrator_id and n.retired_at is null
        where p.retired_at is null
          and exists (select 1 from public_chain_links l where l.narrator_id = p.narrator_id)
          and not exists (select 1 from narrator_locations nl where nl.narrator_id = p.narrator_id and nl.retired_at is null)
          and not exists (select 1 from narrator_residences r where r.narrator_id = p.narrator_id and r.retired_at is null)
          and (nullif(trim(coalesce(p.birth_place, '')), '') is not null or nullif(trim(coalesce(p.death_place, '')), '') is not null)`;
      for (const profile of profiles) {
        for (const [field, relation] of [['birth_place', 'born'], ['death_place', 'died']] as const) {
          const raw = profile[field] as string | null;
          if (!raw || !raw.trim()) continue;
          const result = resolveLexiconPlace(raw);
          if ('reason' in result) {
            if (result.reason !== 'placeholder or empty') skipped[`${raw.toLowerCase().trim()} (${field}) -> ${result.reason}`] = (skipped[`${raw.toLowerCase().trim()} (${field}) -> ${result.reason}`] ?? 0) + 1;
            continue;
          }
          const tag = `${result.key} (${relation})`;
          linked[tag] = (linked[tag] ?? 0) + 1;
          total += 1;
          narratorsTouched.add(String(profile.narrator_id));
          if (!apply) continue;
          const [row] = await tx`insert into narrator_locations (narrator_id, location_id, relation, created_by)
            select ${profile.narrator_id}, ${result.locationId}, ${relation}::location_relation, ${ACTOR}
            where not exists (select 1 from narrator_locations where narrator_id = ${profile.narrator_id} and location_id = ${result.locationId}
              and relation = ${relation}::location_relation and retired_at is null) returning id`;
          if (!row) continue;
          await tx`insert into context_gap_writes (id, row_table, row_id, action, run_id, agent_id, detail)
            values (${`w:${randomUUID()}`}, 'narrator_locations', ${String(row.id)}, 'create', ${RUN_ID}, ${AGENT_ID}, ${tx.json({
              narrator_id: profile.narrator_id, location_id: result.locationId, relation, citation_id: null,
              provenance: { source: 'narrator_lexicon_profiles', field, raw_text: raw, bundle_id: profile.bundle_id, raw_profile_sha256: profile.raw_profile_sha256, source_locator: profile.source_locator },
              inference: 'deterministic string match (src/scripts/db/context-gaps/link-lexicon-places.ts)', place_key: result.key } as postgres.JSONValue)})`;
        }
      }
    });
    console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', run: RUN_ID, links: total, narrators: narratorsTouched.size, linked_by_place: linked, skipped }, null, 2));
  } finally {
    await db.end({ timeout: 5 });
  }
}

if (/link-lexicon-places\.ts$/.test(process.argv[1] ?? '')) {
  main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
