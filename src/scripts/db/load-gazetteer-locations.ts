/**
 * Idempotent loader for gazetteer-backed place rows in
 * `datasets/hadith-data/history/location_gazetteer_additions.jsonl` into Postgres `locations`.
 * Same row shape as load-history-rijal.ts (origin ai_research, unverified); existing rows are NEVER overwritten
 * (ON CONFLICT DO NOTHING). Each row names its coordinate source in `coordinates_basis`.
 *
 *   npx tsx --conditions=react-server src/scripts/db/load-gazetteer-locations.ts --dry-run --database production
 *   npx tsx --conditions=react-server src/scripts/db/load-gazetteer-locations.ts --database production --confirm-production
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config as loadEnvironment } from 'dotenv';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { connectionOptions } from '../../db/connection-options';
import * as schema from '../../db/schema';
import { locations } from '../../db/schema/history';
import { resolveTargetDatabase } from '../../db/target-database';

export const LOADER_ACTOR = 'system:load-gazetteer-locations';
export const DEFAULT_INPUT_REL_PATH = 'datasets/hadith-data/history/location_gazetteer_additions.jsonl';

export interface GazetteerLocationRow {
  id: string;
  name: string;
  nameArabic: string;
  modernCountry: string;
  region: string;
  kind: string;
  formsAr: string[];
  latitude: number;
  longitude: number;
  coordinatesBasis: string;
  reasonAdded: string;
  citedInCitationIds: string[];
}

/** Parses and validates one JSONL line; coordinates and a named source are mandatory (no fabricated places). */
export function parseGazetteerRow(line: string): GazetteerLocationRow {
  const raw = JSON.parse(line) as Record<string, unknown>;
  const text = (key: string): string => {
    const value = raw[key];
    if (typeof value !== 'string' || value.trim() === '') throw new Error(`${String(raw.id)}: missing ${key}`);
    return value.trim();
  };
  const latitude = raw.latitude;
  const longitude = raw.longitude;
  if (typeof latitude !== 'number' || latitude < -90 || latitude > 90) throw new Error(`${String(raw.id)}: bad latitude`);
  if (typeof longitude !== 'number' || longitude < -180 || longitude > 180) throw new Error(`${String(raw.id)}: bad longitude`);
  return {
    id: text('id'),
    name: text('name'),
    nameArabic: text('name_arabic'),
    modernCountry: text('modern_country'),
    region: text('region'),
    kind: text('kind'),
    formsAr: Array.isArray(raw.forms_ar) ? raw.forms_ar.map(String) : [],
    latitude,
    longitude,
    coordinatesBasis: text('coordinates_basis'),
    reasonAdded: text('reason_added'),
    citedInCitationIds: Array.isArray(raw.cited_in_citation_ids) ? raw.cited_in_citation_ids.map(String) : [],
  };
}

export function readGazetteerRows(filePath: string): GazetteerLocationRow[] {
  return readFileSync(filePath, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map(parseGazetteerRow);
}

export async function executeLoad(argv: readonly string[]): Promise<void> {
  const dryRun = argv.includes('--dry-run');
  loadEnvironment({ path: '.env.local', quiet: true });
  const target = resolveTargetDatabase(dryRun ? [...argv, '--confirm-production'] : argv, { required: true });
  const rows = readGazetteerRows(resolve(process.cwd(), DEFAULT_INPUT_REL_PATH));
  console.log(`[load-gazetteer-locations] Target: ${target.name} (${dryRun ? 'DRY RUN' : 'LIVE WRITE'}), ${rows.length} rows`);

  const sqlClient = postgres(target.url, connectionOptions(target.url, 2));
  const db = drizzle(sqlClient, { schema });
  try {
    const inserted = dryRun
      ? []
      : await db
          .insert(locations)
          .values(
            rows.map((row) => ({
              id: row.id,
              name: row.name,
              nameArabic: row.nameArabic,
              modernCountry: row.modernCountry,
              region: row.region,
              description: row.reasonAdded,
              latitude: row.latitude,
              longitude: row.longitude,
              verificationStatus: 'unverified' as const,
              origin: 'ai_research' as const,
              kind: row.kind,
              formsAr: row.formsAr,
              citedInCitationIds: row.citedInCitationIds,
              coordinatesBasis: row.coordinatesBasis,
              createdBy: LOADER_ACTOR,
              updatedBy: LOADER_ACTOR,
            })),
          )
          .onConflictDoNothing({ target: locations.id })
          .returning({ id: locations.id });
    for (const row of rows) console.log(`  ${row.id}  ${row.name}  (${row.latitude}, ${row.longitude})  <- ${row.coordinatesBasis}`);
    console.log(
      dryRun
        ? '[load-gazetteer-locations] Dry-run complete. 0 rows written.'
        : `[load-gazetteer-locations] Inserted ${inserted.length} new rows (${rows.length - inserted.length} already present).`,
    );
  } finally {
    await sqlClient.end({ timeout: 5 });
  }
}

if (process.argv[1]?.endsWith('load-gazetteer-locations.ts')) {
  executeLoad(process.argv.slice(2)).catch((error) => {
    console.error('[load-gazetteer-locations] FAILED:', error);
    process.exit(1);
  });
}
