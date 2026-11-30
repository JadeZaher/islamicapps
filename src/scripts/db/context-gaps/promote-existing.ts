/**
 * One-off AI-review promotion of the pre-existing timeline content (events, snapshots, residences, affiliations, bios,
 * parallels): a row becomes agent_reviewed only if its citation quote re-verifies against a checksummed source.
 * Events without a citation borrow the first verifying citation of their own temporal assertions.
 * Prints one line per row with the reason it stayed candidate. See src/scripts/db/context-gaps/AGENTS.md §Promotion.
 *
 * Usage: npx tsx src/scripts/db/context-gaps/promote-existing.ts --database production --confirm-production [--dry-run]
 */
import postgres from 'postgres';
import { connectionOptions } from '../../../db/connection-options';
import { resolveTargetDatabase } from '../../../db/target-database';
import { CliError, reviewCitation, reviewRow, type Context } from './gapfill-cli';

const RUN_ID = 'promote-existing-2026-11-29';
const AGENT_ID = 'promotion-pass';

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const target = resolveTargetDatabase(argv, { required: true });
  const db = postgres(target.url, { ...connectionOptions(target.url, 1), onnotice: () => {} });
  const tally: Record<string, { promoted: number; kept: number; reasons: Record<string, number> }> = {};
  const note = (table: string, id: string, ok: boolean, reason = '') => {
    tally[table] ??= { promoted: 0, kept: 0, reasons: {} };
    if (ok) tally[table].promoted += 1;
    else { tally[table].kept += 1; tally[table].reasons[reason] = (tally[table].reasons[reason] ?? 0) + 1; }
    console.log(JSON.stringify({ table, id, promoted: ok, reason: reason || undefined }));
  };
  try {
    await db.begin(async (tx) => {
      const [dv] = await tx`select id from dataset_versions where is_current`;
      const ctx: Context = { db: tx, flags: {}, runId: RUN_ID, agentId: AGENT_ID, actor: `agent:${RUN_ID}:${AGENT_ID}`, datasetVersionId: String(dv.id), out: () => {} };
      const attempt = async (table: string, id: string, run: () => Promise<unknown>) => {
        try {
          await tx.savepoint(async (sp) => { ctx.db = sp; await run(); });
          note(table, id, true);
        } catch (error) {
          note(table, id, false, (error instanceof Error ? error.message : String(error)).replace(/\[.*\]$/, '').slice(0, 120));
        } finally {
          ctx.db = tx;
        }
      };
      const candidates = async (table: string, key = 'id') =>
        (await tx.unsafe(`select ${key} as id from ${table} where retired_at is null and review_state::text not in ('human_verified','source_verified','agent_reviewed') order by 1`)).map((row) => String(row.id));
      for (const [label, table] of [['snapshots', 'place_snapshots'], ['residences', 'narrator_residences'], ['affiliations', 'narrator_affiliations'], ['parallels', 'external_tradition_parallels']] as const) {
        for (const id of await candidates(table)) await attempt(table, id, () => reviewRow(ctx, label, id, null));
      }
      const bios = await tx`select narrator_id as id from narrator_bios where retired_at is null and status <> 'published' order by 1`;
      for (const { id } of bios) await attempt('narrator_bios', String(id), () => reviewRow(ctx, 'bios', String(id), null));
      const events = await tx`select id, citation_id from historical_events where retired_at is null and verification_status::text not in ('human_verified','source_verified','agent_reviewed') order by id`;
      for (const event of events) {
        await attempt('historical_events', String(event.id), async () => {
          if (!event.citation_id) {
            const assertions = await ctx.db`select ta.id, ta.citation_id from temporal_assertions ta where ta.event_id = ${event.id} and ta.retired_at is null and ta.citation_id is not null order by ta.id`;
            if (assertions.length === 0) throw new CliError('no citation and no cited temporal assertion');
            let chosen: string | null = null;
            let lastReason = '';
            for (const assertion of assertions) {
              const check = await reviewCitation(ctx.db, String(assertion.citation_id));
              if (check.ok) { chosen = String(assertion.citation_id); await ctx.db`update temporal_assertions set review_state = 'agent_reviewed' where id = ${assertion.id} and review_state::text not in ('human_verified','source_verified')`; break; }
              lastReason = check.reason ?? '';
            }
            if (!chosen) throw new CliError(`assertion citations do not verify: ${lastReason}`);
            await ctx.db`update historical_events set citation_id = ${chosen} where id = ${event.id}`;
          }
          await reviewRow(ctx, 'events', String(event.id), null);
        });
      }
      console.log(JSON.stringify({ summary: tally, dry_run: dryRun }, null, 1));
      if (dryRun) throw new Error('__dry_run__');
    });
  } catch (error) {
    if (!(error instanceof Error && error.message === '__dry_run__')) throw error;
  } finally {
    await db.end({ timeout: 5 });
  }
}

void main();
