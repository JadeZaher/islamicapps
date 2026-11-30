/**
 * Creates/refreshes the `gapfill_writer` role (ops/gapfill-writer-role.sql) and, on first run, generates its password
 * and writes DATABASE_URL_GAPFILL to .env.local. Never prints the password or the URL.
 *
 *   npx tsx src/db/ops/apply-gapfill-role.ts --database production --confirm-production [--rotate]
 *
 * See src/db/AGENTS.md §Gap-fill role.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';
import { connectionOptions } from '../connection-options';
import { resolveTargetDatabase } from '../target-database';

const ROLE = 'gapfill_writer';
const ENV_FILE = '.env.local';

async function main() {
  const target = resolveTargetDatabase(process.argv, { required: true });
  if (target.name !== 'production') throw new Error('The gap-fill role is applied to the production database.');
  const envText = readFileSync(ENV_FILE, 'utf8');
  const hasUrl = /^DATABASE_URL_GAPFILL=./m.test(envText);
  const rotate = process.argv.includes('--rotate');
  const admin = postgres(target.url, { ...connectionOptions(target.url, 1), onnotice: () => {} });
  try {
    await admin.unsafe(readFileSync(path.resolve('src/db/ops/gapfill-writer-role.sql'), 'utf8'));
    if (!hasUrl || rotate) {
      const password = randomBytes(24).toString('hex');
      await admin.unsafe(`alter role ${ROLE} password '${password}'`);
      const url = new URL(target.url);
      url.username = ROLE;
      url.password = password;
      const line = `DATABASE_URL_GAPFILL=${url.toString()}`;
      const separator = envText.endsWith('\n') ? '' : '\n';
      writeFileSync(ENV_FILE, hasUrl ? envText.replace(/^DATABASE_URL_GAPFILL=.*$/m, () => line) : `${envText}${separator}${line}\n`);
      console.log(`${ROLE}: created/updated; DATABASE_URL_GAPFILL written to ${ENV_FILE}.`);
    } else {
      console.log(`${ROLE}: grants refreshed; DATABASE_URL_GAPFILL already present (pass --rotate to reissue).`);
    }
  } finally {
    await admin.end({ timeout: 5 });
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
