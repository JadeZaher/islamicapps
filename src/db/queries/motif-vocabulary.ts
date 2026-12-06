/** Controlled motif vocabulary for the report-context lane, and the explicit motif -> timeline-track mapping. Pure: shared by the gap-fill CLI and the timeline read. See src/scripts/db/context-gaps/AGENTS.md §Report context. */
import type { TimelineTrackCategory } from './timeline-contracts';

export interface MotifDefinition {
  name: string;
  /** Arabic label, stored in motif_tags.description with the English gloss (the table has no Arabic column). */
  nameAr: string;
  category: 'ESCHATOLOGY' | 'CREATION' | 'PROPHETIC_STORIES' | 'LEGAL' | 'WISDOM' | 'PERSIAN_INFLUENCE' | 'COSMOLOGY';
  gloss: string;
  /** Track whose published events share this subject; null = no event track is linked by subject. */
  track: TimelineTrackCategory | null;
}

export const MOTIF_VOCABULARY: Record<string, MotifDefinition> = {
  'banu-israil': { name: 'Banu Isra\'il', nameAr: 'بنو إسرائيل', category: 'PROPHETIC_STORIES', gloss: 'The report speaks of the Children of Israel.', track: null },
  'prophethood-finality': { name: 'Finality of prophethood', nameAr: 'لا نبي بعدي', category: 'PROPHETIC_STORIES', gloss: 'The report says no prophet follows Muhammad.', track: 'legal_theological' },
  'caliphate-succession': { name: 'Caliphate and succession', nameAr: 'الخلافة', category: 'LEGAL', gloss: 'The report speaks of who succeeds the Prophet or a ruler.', track: 'political' },
  'bay-a': { name: 'Pledge of allegiance (bay\'a)', nameAr: 'البيعة', category: 'LEGAL', gloss: 'The report speaks of the pledge given to a ruler.', track: 'political' },
  'rights-of-rulers': { name: 'Rights of rulers and ruled', nameAr: 'حق الراعي والرعية', category: 'LEGAL', gloss: 'The report speaks of what rulers are owed and what they owe.', track: 'political' },
  'fitna': { name: 'Fitna (civil strife)', nameAr: 'الفتنة', category: 'ESCHATOLOGY', gloss: 'The report speaks of strife or trial within the community.', track: 'political' },
  'obedience-to-rulers': { name: 'Obedience to rulers', nameAr: 'طاعة الأمير', category: 'LEGAL', gloss: 'The report speaks of hearing and obeying those in authority.', track: 'political' },
};

export const MOTIF_SLUGS = Object.keys(MOTIF_VOCABULARY);
export const motifTagId = (slug: string) => `motif:gf:${slug}`;
export const motifSlugOfTagId = (id: string) => (id.startsWith('motif:gf:') ? id.slice('motif:gf:'.length) : null);
