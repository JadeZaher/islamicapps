/** How public chains stand, by tier, overall and per tradition, computed live (src/db/AGENTS.md §AI review tier). */
import 'server-only';
import { sql } from 'drizzle-orm';
import { rows } from './sql-helpers';

/** The tiers in the order /method shows them; "no chain by reading" counts reports (their chains are retired), the rest count chains. */
export const CHAIN_TIERS = [
  'rule_uncertain',
  'rule_checked',
  'read_by_two_models',
  'agent_reviewed',
  'agent_verified',
  'verified_by_person',
  'no_chain_by_reading',
] as const;
export type ChainTier = (typeof CHAIN_TIERS)[number];

export interface ChainTierCoverage {
  /** tradition code -> tier -> count; `all` is every tradition together. */
  counts: Record<string, Record<ChainTier, number>>;
  traditions: string[];
}

const emptyRow = (): Record<ChainTier, number> => Object.fromEntries(CHAIN_TIERS.map((tier) => [tier, 0])) as Record<ChainTier, number>;

/**
 * One tier per live public chain: a person's confirmation; else, read by model, "agent verified" (Agent reviewed and a matched witness),
 * "Agent reviewed" (unified Agent Review, including historical AI-reviewed or corrected records, not disputed) or "read by two models";
 * else the structure gate's status. Disputed readings stay in "read by two models". Reports whose applied reading found no chain are counted once each.
 * Read from the write-maintained `chain_tier_counts` (drizzle/core/0029; src/db/queries/AGENTS.md §Chain tier counts).
 */
export async function getChainTierCoverage(): Promise<ChainTierCoverage> {
  const found = await rows<{ tradition: string; tier: ChainTier; n: number }>(sql`
    select tradition_code as tradition, tier, n from chain_tier_counts_current()`);
  const counts: Record<string, Record<ChainTier, number>> = { all: emptyRow() };
  for (const row of found) {
    const tradition = row.tradition.toLowerCase();
    counts[tradition] ??= emptyRow();
    counts[tradition][row.tier] += row.n;
    counts.all[row.tier] += row.n;
  }
  return { counts, traditions: Object.keys(counts).filter((key) => key !== 'all').sort() };
}
