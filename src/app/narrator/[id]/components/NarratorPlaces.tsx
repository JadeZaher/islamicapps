import type { NarratorPlaceItem, NarratorPlaces as NarratorPlacesData, PlaceExplainer } from '@/db/queries/timeline-contracts';
import { ArabicText } from '@/components/ArabicText';
import { CitationLink } from '@/components/timeline/CitationLink';

const ROLE_LABELS: Record<string, string> = {
  born: 'Born', died: 'Died', resided: 'Resided', studied: 'Studied', taught: 'Taught', qadi: 'Judge', governor: 'Governor',
  rihla_visit: 'Travelled', tribe: 'Tribe', mawla_of: 'Client (mawlā) of', legal_school: 'Legal school',
  theological_tendency: 'Theological tendency', political_faction: 'Political faction', convert_background: 'Convert background', profession: 'Profession',
};

const INFERENCE_LABELS: Record<string, string> = {
  direct: 'Stated in the source',
  derived_from_nisba: 'Inferred from the nisba (name)',
  derived_from_teacher_link: 'Inferred from a teacher link',
};

const TIER_LABELS: Record<string, string> = {
  agent_reviewed: 'Agent reviewed', human_verified: 'Verified by a person', source_verified: 'Verified against the source', candidate_only: 'Candidate',
};

function years(item: NarratorPlaceItem): string | null {
  if (item.year_min === null && item.year_max === null) return null;
  if (item.year_min === item.year_max || item.year_max === null) return `${item.year_min} AH`;
  if (item.year_min === null) return `by ${item.year_max} AH`;
  return `${item.year_min}–${item.year_max} AH`;
}

/** The facts of the explainer, in reading order; exported for the flow test. */
export function explainerRows(explainer: PlaceExplainer, reviewState: string | null): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  rows.push(['Derived', INFERENCE_LABELS[explainer.inference ?? 'direct'] ?? explainer.inference ?? 'Stated in the source']);
  if (explainer.confidence) rows.push(['Confidence', explainer.confidence === 'conflict' ? 'Sources conflict' : explainer.confidence]);
  if (explainer.work_date !== null) {
    rows.push(['Work date', `Author died ${explainer.work_date} AH${explainer.quoted_authority ? `; quoting ${explainer.quoted_authority}` : ''}`]);
  } else if (explainer.quoted_authority) rows.push(['Quoting', explainer.quoted_authority]);
  if (explainer.ocr) rows.push(['Text', 'Uncorrected OCR']);
  if (explainer.openiti_uri) rows.push(['OpenITI', explainer.openiti_uri]);
  // The citation already carries its own tier tag; name the row's tier only when it says something different.
  if (reviewState && reviewState !== explainer.citation.review_state) rows.push(['Review', TIER_LABELS[reviewState] ?? reviewState]);
  return rows;
}

function Explainer({ item }: { item: NarratorPlaceItem }) {
  const explainer = item.explainer;
  if (!explainer) return null;
  return (
    <details className="mt-1 text-sm" data-place-explainer={item.id}>
      <summary className="cursor-pointer text-ink-muted">Why this link</summary>
      <div className="mt-2 space-y-2 border-s-2 border-rule ps-3">
        {explainer.quote_ar && <blockquote><ArabicText>{explainer.quote_ar}</ArabicText></blockquote>}
        {explainer.quote_en && <blockquote className="text-ink" dir="auto">{explainer.quote_en}</blockquote>}
        <p><CitationLink citation={explainer.citation} /></p>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1">
          {explainerRows(explainer, item.review_state).map(([term, value]) => (
            <div key={term} className="contents">
              <dt className="text-ink-muted">{term}</dt>
              <dd className={term === 'OpenITI' ? 'break-all' : undefined}>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </details>
  );
}

function PlaceName({ item }: { item: NarratorPlaceItem }) {
  const name = item.place_name ?? item.label ?? 'Unnamed place';
  const arabic = item.place_name_ar ? <> <ArabicText>{item.place_name_ar}</ArabicText></> : null;
  if (item.wikidata_qid) {
    return (
      <span>
        <a href={`https://www.wikidata.org/wiki/${item.wikidata_qid}`} target="_blank" rel="noopener noreferrer" className="underline">{name}</a>{arabic}
      </span>
    );
  }
  return <span>{name}{arabic}</span>;
}

function ItemRow({ item }: { item: NarratorPlaceItem }) {
  const when = years(item);
  return (
    <li className="py-2" data-place-kind={item.kind}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        {item.kind === 'affiliation' ? <span>{item.label}</span> : <PlaceName item={item} />}
        <span className="type-label text-ink-muted">{ROLE_LABELS[item.role] ?? item.role}</span>
        {when && <span className="text-ink-muted">{when}</span>}
        {item.kind !== 'affiliation' && <a href="#life-and-times-heading" className="text-sm text-ink-muted underline">On the timeline</a>}
      </div>
      <Explainer item={item} />
    </li>
  );
}

/** Places detail on every narrator page: residences, place links and affiliations, each with why we link them. */
export function NarratorPlaces({ places }: { places: NarratorPlacesData }) {
  // A residence and a place link for the same place and role say the same thing: show the residence (it has dates).
  const residenceKeys = new Set(places.items.filter((item) => item.kind === 'residence').map((item) => `${item.location_id}:${item.role}`));
  const placeItems = places.items.filter((item) => item.kind === 'residence' || (item.kind === 'link' && !residenceKeys.has(`${item.location_id}:${item.role}`)));
  const affiliations = places.items.filter((item) => item.kind === 'affiliation');
  const searched = [...new Set(places.searched.flatMap((outcome) => outcome.sources))];
  return (
    <section aria-labelledby="places-heading" data-narrator-places>
      <h2 id="places-heading" className="section-rule type-label mb-4">Places</h2>
      {placeItems.length === 0 ? (
        <div className="text-ink-muted" data-places-empty>
          <p>No place is recorded yet.</p>
          {searched.length > 0 && <p className="mt-1 text-sm">Searched without a source: {searched.join('; ')}.</p>}
        </div>
      ) : (
        <ul className="divide-y divide-rule">{placeItems.map((item) => <ItemRow key={`${item.kind}:${item.id}`} item={item} />)}</ul>
      )}
      {affiliations.length > 0 && (
        <>
          <h3 className="type-label mt-6 mb-2">Affiliations</h3>
          <ul className="divide-y divide-rule">{affiliations.map((item) => <ItemRow key={`a:${item.id}`} item={item} />)}</ul>
        </>
      )}
    </section>
  );
}
