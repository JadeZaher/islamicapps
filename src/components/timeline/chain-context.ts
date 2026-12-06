/**
 * Hadith-level context derived from each narrator in the chain (pure, client-safe). Per narrator: the published events
 * inside their recorded life (`relationToLife`, never an invented year), their residences, affiliations, place
 * snapshots and parallels. The composition runs from the compiler (the collection's own entry) up to the Prophet, the way a reader walks the sanad back, and every item
 * names the narrators it belongs to. See src/components/AGENTS.md §Time and place.
 */
import type {
  ChainFamilyTimeline,
  ChainTransmitter,
  EventEntry,
  ExternalTraditionParallelEntry,
  LifeRelation,
  NarratorAffiliationEntry,
  NarratorResidenceEntry,
  PlaceSnapshotEntry,
} from '@/db/queries/timeline-contracts';
import { basisLabel, formatRange, relationToLife } from '@/db/queries/timeline-rules';

export interface NarratorContext {
  key: string;
  /** 1-based place in the composition (the compiler's side first). */
  order: number;
  narrator_id: string | null;
  name: string;
  /** "93–110 AH", "d. 110 AH", "b. 60 AH"; null when no usable year is recorded. */
  window: string | null;
  /** Each recorded date with its basis, side by side when sources disagree (e.g. lexicon 196, biography 198). */
  dateClaims: string[];
  competing: boolean;
  events: Array<{ event: EventEntry; relation: LifeRelation }>;
  residences: NarratorResidenceEntry[];
  affiliations: NarratorAffiliationEntry[];
  placeSnapshots: PlaceSnapshotEntry[];
  parallels: ExternalTraditionParallelEntry[];
  /** Lexicon places as recorded (born, died, region), when no residence is published. */
  places: string[];
}

export interface SubjectEvent {
  event: EventEntry;
  motif: string | null;
}

export interface ChainContextData {
  narrators: NarratorContext[];
  /** Events inside at least one narrator's life, in chain order then by start. */
  events: EventEntry[];
  residences: NarratorResidenceEntry[];
  affiliations: NarratorAffiliationEntry[];
  placeSnapshots: PlaceSnapshotEntry[];
  parallels: ExternalTraditionParallelEntry[];
  /** Entry id to the narrators it belongs to. */
  attributions: Record<string, string[]>;
  subjectEvents: SubjectEvent[];
}

/** Narrator fields another lane adds to a chain transmitter; read defensively until the contract carries them. */
type TransmitterWithParallels = ChainTransmitter & { parallels?: ExternalTraditionParallelEntry[] };

/** The Latin part of a "Latin … Arabic" name string, else the string as is. */
function shortName(transmitter: ChainTransmitter): string {
  const text = (transmitter.name_en || transmitter.name_ar || transmitter.surface_ar || '').trim();
  const latin = text.split(/\s*[؀-ۿ]/)[0].trim();
  return latin || text;
}

function lifeWindow(transmitter: ChainTransmitter): string | null {
  const { birth, death } = transmitter.lifespan;
  if (birth && death) return formatRange({ min: birth.min, max: death.max });
  if (death) return `d. ${formatRange(death)}`;
  if (birth) return `b. ${formatRange(birth)}`;
  return null;
}

function dateClaimLines(transmitter: ChainTransmitter): string[] {
  return transmitter.lifespan.claims
    .filter((claim) => claim.usable)
    .map((claim) => `${claim.event === 'birth' ? 'b.' : 'd.'} ${formatRange(claim.range)} (${basisLabel(claim.basis)})`);
}

function subjectEventsOf(family: ChainFamilyTimeline): SubjectEvent[] {
  const raw = (family as unknown as { subject_events?: unknown }).subject_events;
  if (!Array.isArray(raw)) return [];
  // One entry per event: the server repeats a track's events under every motif mapped to it.
  const seen = new Set<string>();
  return raw.flatMap((item): SubjectEvent[] => {
    const record = item as { event?: EventEntry; motif?: string | { name?: string | null; slug?: string } | null } & Partial<EventEntry>;
    const event = record.event ?? (record.id && record.name ? (record as EventEntry) : null);
    if (!event || seen.has(String(event.id))) return [];
    seen.add(String(event.id));
    // `motif` is a ReportMotifEntry from the server (timeline-contracts.ts); the label is its name.
    const motif = typeof record.motif === 'string' ? record.motif : (record.motif?.name ?? record.motif?.slug ?? null);
    return [{ event, motif }];
  });
}

export function buildChainContext(family: ChainFamilyTimeline): ChainContextData {
  const seen = new Set<string>();
  const transmitters: ChainTransmitter[] = [];
  for (const chain of family.chains) {
    for (const transmitter of chain.transmitters) {
      const key = transmitter.narrator_id ?? transmitter.mention_id;
      if (seen.has(key)) continue;
      seen.add(key);
      transmitters.push(transmitter);
    }
  }

  // Data is earliest first; the context walks back from the compiler.
  const narrators: NarratorContext[] = transmitters.reverse().map((transmitter, index) => {
    const id = transmitter.narrator_id;
    const events = family.events.flatMap((event) => {
      const relation = relationToLife(transmitter.lifespan, event);
      return relation ? [{ event, relation }] : [];
    });
    const residences = id ? (family.residences ?? []).filter((item) => item.narrator_id === id) : [];
    const placeIds = new Set([...residences.map((item) => item.location_id), ...transmitter.places.map((place) => place.location_id)]);
    const placeSnapshots = (family.place_snapshots ?? []).filter((snapshot) => {
      if (!placeIds.has(snapshot.location_id)) return false;
      const start = snapshot.year_min ?? snapshot.year_max;
      const end = snapshot.year_max ?? snapshot.year_min;
      return start !== null && end !== null && relationToLife(transmitter.lifespan, { start, end }) !== null;
    });
    return {
      key: transmitter.narrator_id ?? transmitter.mention_id,
      order: index + 1,
      narrator_id: id,
      name: shortName(transmitter),
      window: lifeWindow(transmitter),
      dateClaims: dateClaimLines(transmitter),
      competing: transmitter.lifespan.competing,
      events,
      residences,
      affiliations: id ? (family.affiliations ?? []).filter((item) => item.narrator_id === id) : [],
      placeSnapshots,
      parallels: (transmitter as TransmitterWithParallels).parallels ?? [],
      places: [...new Set(transmitter.places.map((place) => place.place))],
    };
  });

  const attributions: Record<string, string[]> = {};
  const attribute = (id: string, name: string) => {
    const names = (attributions[id] ??= []);
    if (!names.includes(name)) names.push(name);
  };
  const firstSeen = new Map<string, number>();
  const unique = <T extends { id: string }>(pick: (narrator: NarratorContext) => T[]): T[] => {
    const byId = new Map<string, T>();
    for (const narrator of narrators) {
      for (const item of pick(narrator)) {
        attribute(item.id, narrator.name);
        if (!byId.has(item.id)) byId.set(item.id, item);
        if (!firstSeen.has(item.id)) firstSeen.set(item.id, narrator.order);
      }
    }
    return [...byId.values()];
  };

  const events = unique((narrator) => narrator.events.map((item) => item.event)).sort(
    (left, right) => (firstSeen.get(left.id) ?? 0) - (firstSeen.get(right.id) ?? 0) || left.start - right.start,
  );
  const residences = unique((narrator) => narrator.residences);
  const affiliations = unique((narrator) => narrator.affiliations);
  const placeSnapshots = unique((narrator) => narrator.placeSnapshots);
  const narratorParallels = unique((narrator) => narrator.parallels);
  const reportParallels = (family.parallels ?? []).filter((item) => !narratorParallels.some((own) => own.id === item.id));

  return {
    narrators,
    events,
    residences,
    affiliations,
    placeSnapshots,
    parallels: [...narratorParallels, ...reportParallels],
    attributions,
    subjectEvents: subjectEventsOf(family),
  };
}
