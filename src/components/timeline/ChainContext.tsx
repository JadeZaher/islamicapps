'use client';

/**
 * Context of a report, derived from its narrators: for each transmitter in chain order (the Prophet down to the
 * compiler) the events inside their recorded life, their places and parallels; then the layers over the whole
 * composition, each item naming the narrators it belongs to. Server component; the layer switches are the client part.
 * See src/components/AGENTS.md §Time and place.
 */
import type { ChainFamilyTimeline, LifeRelation } from '@/db/queries/timeline-contracts';
import { CitationLink } from './CitationLink';
import { buildChainContext, type NarratorContext } from './chain-context';
import { ContextLayers, formatContextInterval } from './ContextLayers';
import styles from './timeline.module.css';

const RELATION_LABELS: Record<LifeRelation, string> = {
  during_lifetime: 'during the recorded lifetime',
  at_death: 'at the recorded death year',
  at_birth: 'at the recorded birth year',
};

function NarratorDetail({ narrator }: { narrator: NarratorContext }) {
  return (
    <div>
      {narrator.dateClaims.length > 0 && (
        <p className={styles.itemDetail}>Recorded dates: {narrator.dateClaims.join('; ')}</p>
      )}
      {narrator.places.length > 0 && <p className={styles.itemDetail}>Places: {narrator.places.join(' / ')}</p>}
      {narrator.residences.length > 0 && (
        <p className={styles.itemDetail}>
          Residences: {narrator.residences.map((item) => `${item.location_name ?? item.location_id} (${item.role.replace(/_/g, ' ')})`).join('; ')}
        </p>
      )}
      {narrator.affiliations.length > 0 && <p className={styles.itemDetail}>Affiliations: {narrator.affiliations.map((item) => item.label).join('; ')}</p>}
      {narrator.events.length > 0 && (
        <ul className={styles.list}>
          {narrator.events.map(({ event, relation }) => (
            <li key={event.id} className={styles.listItem}>
              <span className={styles.listYear}>{formatContextInterval(event)}</span>
              <div>
                <span>{event.name}</span>
                <span className={styles.basis}> · {RELATION_LABELS[relation]}</span>
                {event.citation && (
                  <>
                    {' · '}
                    <CitationLink citation={event.citation} />
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {narrator.parallels.length > 0 && <p className={styles.itemDetail}>Parallels: {narrator.parallels.map((item) => item.source_work).join('; ')}</p>}
    </div>
  );
}

export function ChainContext({ family, headingId = 'chain-context-heading' }: { family: ChainFamilyTimeline; headingId?: string }) {
  const context = buildChainContext(family);
  const undated = context.narrators.filter((narrator) => !narrator.window);
  const dated = context.narrators.filter((narrator) => narrator.window);
  const hasLayerData =
    context.events.length + context.residences.length + context.affiliations.length + context.placeSnapshots.length + context.parallels.length > 0;
  if (context.narrators.length === 0 && context.subjectEvents.length === 0) return null;

  return (
    <section className={styles.root} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.heading}>Context of the narrators</h2>
      <p className={styles.note}>
        From the compiler back to the Prophet ﷺ, narrator by narrator; the {' '}<a href="#matn-heading" className="link-row">report text</a> is the collection's own entry. Each item belongs to the narrators named after it; where sources differ, each date is listed with its basis.
        {family.audience === 'review' && ' Reviewer view: unreviewed data is included and labelled.'}
      </p>

      {dated.length > 0 && (
        <ol className={styles.list} aria-label="Narrators from the compiler back to the Prophet, with their recorded lifetimes">
          {dated.map((narrator) => {
            const count = narrator.events.length;
            const hasDetail = count + narrator.residences.length + narrator.affiliations.length + narrator.places.length + narrator.parallels.length > 0 || narrator.competing;
            const line = (
              <>
                <span>{narrator.name}</span>
                <span className={styles.basis}>
                  {' · '}
                  {narrator.competing ? 'sources differ on the dates' : count === 0 ? 'no event in this lifetime' : `${count} ${count === 1 ? 'event' : 'events'} in this lifetime`}
                </span>
              </>
            );
            return (
              <li key={narrator.key} className={styles.listItem}>
                <span className={styles.listYear}>{narrator.window}</span>
                {hasDetail ? (
                  <details>
                    <summary>{line}</summary>
                    <NarratorDetail narrator={narrator} />
                  </details>
                ) : (
                  <div>{line}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {undated.length > 0 && (
        <p className={styles.note}>
          No dated lifetime{family.audience === 'public' ? ' reviewed and cited' : ''}, so no event is related: {undated.map((narrator) => narrator.name).join('; ')}.
          A generation is not converted into years.
        </p>
      )}

      <ContextLayers
        audience={family.audience}
        events={context.events}
        residences={context.residences}
        affiliations={context.affiliations}
        placeSnapshots={context.placeSnapshots}
        parallels={context.parallels}
        attributions={context.attributions}
      />
      {!hasLayerData && dated.length > 0 && (
        <p className={styles.note}>No event, place or parallel{family.audience === 'public' ? ' reviewed and cited' : ''} falls within these lifetimes.</p>
      )}

      {context.subjectEvents.length > 0 && (
        <>
          <h3 className={styles.subheading}>Events the report concerns</h3>
          <ul className={styles.list}>
            {context.subjectEvents.map(({ event, motif }) => (
              <li key={event.id} className={styles.listItem}>
                <span className={styles.listYear}>{formatContextInterval(event)}</span>
                <div>
                  <span>{event.name}</span>
                  {motif && <span className={styles.basis}> · {motif}</span>}
                  {event.location_name && <span className={styles.basis}> · {event.location_name}</span>}
                  {event.citation && (
                    <>
                      {' · '}
                      <CitationLink citation={event.citation} />
                    </>
                  )}
                  {event.description && <p className={styles.itemDetail}>{event.description}</p>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
