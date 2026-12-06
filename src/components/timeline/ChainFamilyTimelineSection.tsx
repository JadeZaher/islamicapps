/**
 * Ready-to-mount server components for the report page: every chain of a report (and optionally its related
 * reports) on one Hijri axis, with eras, events, chronological notes and the place trail, and the context derived
 * from its narrators.
 *
 * Props contract:
 *   hadithId          the report's stable id (`hadith:k6:10008`), i.e. what the page already resolved from its address.
 *   relatedHadithIds  optional ids of other reports of the same family (e.g. the report-family statement's tellings),
 *                     aligned on the same axis; MAX_FAMILY_REPORTS (12) ids are read in total, the page's own first.
 *   visibility        optional; the page's `requestVisibility()` result. Resolved here when omitted.
 *   familyPromise     optional; `loadChainFamilyTimeline(...)` started once by the page so the context section and the
 *                     chain section share one read.
 *   part              `chains` (default: the axis, with its own context layers), `chains-only` (axis without context
 *                     layers, for a page that mounts `context` separately) or `context` (narrator-derived context).
 * Public visibility shows only published, cited data (often nothing yet); curator visibility under private preview
 * shows lexicon dates, seed eras and events, each labelled. Renders nothing on a failed read.
 * See src/components/AGENTS.md §Time and place.
 */
import { getChainFamilyTimeline } from '@/db/queries/timeline';
import type { ChainFamilyTimeline } from '@/db/queries/timeline-contracts';
import type { ReadVisibility } from '@/db/queries/visibility';
import { requestVisibility } from '@/lib/auth/visibility';
import { ChainContext } from './ChainContext';
import { ChainTimeline } from './ChainTimeline';

export interface ChainFamilyTimelineSectionProps {
  hadithId: string;
  relatedHadithIds?: string[];
  visibility?: ReadVisibility;
  familyPromise?: Promise<ChainFamilyTimeline | null>;
  part?: 'chains' | 'chains-only' | 'context';
}

/** One read of the family's timeline; null on failure. Start it once and pass the promise to each section. */
export async function loadChainFamilyTimeline(hadithId: string, relatedHadithIds: string[], visibility?: ReadVisibility): Promise<ChainFamilyTimeline | null> {
  const ids = [hadithId, ...relatedHadithIds.filter((id) => id !== hadithId)];
  return getChainFamilyTimeline(ids, visibility ?? (await requestVisibility())).catch((error: unknown) => {
    console.error('Chain timeline failed:', error);
    return null;
  });
}

export async function ChainFamilyTimelineSection({ hadithId, relatedHadithIds = [], visibility, familyPromise, part = 'chains' }: ChainFamilyTimelineSectionProps) {
  const family = await (familyPromise ?? loadChainFamilyTimeline(hadithId, relatedHadithIds, visibility));
  if (!family) return null;
  const slug = hadithId.replace(/[^a-zA-Z0-9_-]/g, '-');
  if (part === 'context') return <ChainContext family={family} headingId={`chain-context-${slug}`} />;
  return <ChainTimeline family={family} headingId={`chain-timeline-${slug}`} showContext={part === 'chains'} />;
}
