"""The grading-coverage lane's hadith assessments (`datasets/hadith-data/assessments/`) as projection rows.

The lane's rows reached production through `src/scripts/db/load-assessments.ts`; reading them here makes the projection the source of
truth, so a full load neither retires them nor reverts their review state or canonical grade. Same mapping as that loader
(`parseHadithAssessmentRow`): only `citation_status == "cited"`, the same enums, `statement_ar` before `grade_detail`.
"""
from __future__ import annotations

import gzip
import json
from collections import Counter
from pathlib import Path

GRADE_SCHEMES = {"sunni_7tier", "imami_4tier", "zaydi_3tier", "ibadi_2tier", "unspecified"}
KINDS = {"cited_ruling", "compiler_criterion", "compiler_statement", "collection_label"}
CANONICAL = {"sahih", "hasan", "muwaththaq", "da_if", "majhul", "mursal", "mawdu", "mu_tabar", "mukhtalaf", "ungraded"}
REVIEW_STATES = {"candidate_only", "lexicon_unverified", "source_provided", "source_verified", "human_verified"}


def _text(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    value = value.strip()
    return value or None


def read_lane(path: Path, hadith_ids: set[str]) -> tuple[list[list[object]], Counter]:
    """Projection rows (hadith_assessments column order) for every lane row the loader would write, and counts of what is skipped."""
    rows: list[list[object]] = []
    counts: Counter = Counter()
    with gzip.open(path, "rt", encoding="utf-8") as handle:
        for line in handle:
            row = json.loads(line)
            if row.get("citation_status") != "cited":
                counts["skipped_uncited"] += 1
                continue
            identifier, hadith_id = _text(row.get("id")), _text(row.get("hadith_id"))
            tradition, scheme, kind = _text(row.get("tradition_id")), _text(row.get("grade_scheme")), _text(row.get("kind"))
            grade_raw, source_field, ordinal = _text(row.get("grade_raw")), _text(row.get("source_field")), row.get("ordinal")
            if (not identifier or not hadith_id or not tradition or scheme not in GRADE_SCHEMES or kind not in KINDS
                    or not grade_raw or not source_field or not isinstance(ordinal, int) or isinstance(ordinal, bool)):
                counts["skipped_invalid"] += 1
                continue
            if hadith_id not in hadith_ids:
                counts["skipped_hadith_not_in_projection"] += 1
                continue
            canonical = row.get("grade_canonical")
            state = row.get("review_state")
            volume, page = row.get("cited_volume"), row.get("cited_page")
            rows.append([
                identifier, hadith_id, tradition, scheme, ordinal, kind, _text(row.get("grader")), grade_raw,
                canonical if canonical in CANONICAL else None,
                _text(row.get("statement_ar")) or _text(row.get("grade_detail")),
                _text(row.get("citation_raw")), _text(row.get("cited_work")),
                _text(str(volume)) if volume is not None else None, _text(str(page)) if page is not None else None,
                _text(row.get("citation_id")), source_field, state if state in REVIEW_STATES else "candidate_only",
            ])
            counts["rows"] += 1
    return rows, counts


def overlay(base: list[list[object]], lane_rows: list[list[object]]) -> tuple[list[list[object]], Counter]:
    """Lane rows win by id; ids the base lacks are added."""
    lane_by_id = {row[0]: row for row in lane_rows}
    merged: list[list[object]] = []
    counts: Counter = Counter()
    for row in base:
        replacement = lane_by_id.pop(row[0], None)
        if replacement is None:
            merged.append(row)
        else:
            counts["replaced"] += 1
            merged.append(replacement)
    counts["added"] = len(lane_by_id)
    merged.extend(lane_by_id.values())
    return merged, counts
