/** Pure row -> NarratorPlaceItem mapping for the places detail (no server-only import, so flow tests can use it). */
import type { NarratorPlaceItem, PlaceExplainer } from './timeline-contracts';

type Row = Record<string, unknown>;

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
const num = (value: unknown): number | null => (value === null || value === undefined || value === '' ? null : Number(value));

/** Builds the explainer from a joined citation row; null when the row carries no (visible) citation. */
export function toExplainer(row: Row): PlaceExplainer | null {
  if (!row.c_id) return null;
  const meta = (row.claim_meta && typeof row.claim_meta === 'object' ? row.claim_meta : {}) as Record<string, unknown>;
  return {
    quote_ar: text(row.quote_ar),
    quote_en: text(row.quote_en),
    citation: {
      id: String(row.c_id), work_title: text(row.work_title), work_title_ar: text(row.work_title_ar), author: text(row.work_author),
      edition: text(row.edition), volume: text(row.c_volume), page: text(row.c_page), locator: text(row.c_locator), url: text(row.c_url),
      review_state: text(row.c_state),
    },
    inference: text(meta.inference) ?? 'direct',
    confidence: text(meta.confidence),
    ocr: meta.ocr === true,
    work_date: num(meta.work_date),
    quoted_authority: text(meta.quoted_authority),
    openiti_uri: text(meta.openiti_uri),
  };
}

export function toItem(kind: NarratorPlaceItem['kind'], row: Row): NarratorPlaceItem {
  return {
    kind, id: String(row.id), role: String(row.role), location_id: text(row.location_id), place_name: text(row.place_name),
    place_name_ar: text(row.place_name_ar), wikidata_qid: text(row.qid), latitude: num(row.latitude), longitude: num(row.longitude),
    label: text(row.label), year_min: num(row.year_min), year_max: num(row.year_max), review_state: text(row.review_state),
    explainer: toExplainer(row),
  };
}

