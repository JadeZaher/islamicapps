"""Inferred identity candidates for mentions no source names (owner rulings 2026-11-29; pg_export/AGENTS.md §Inferred identity).

Runs once over the finished mention and candidate rows (after chain-fix replay), adds candidate rows only, never a standing
identity: an inferred candidate is shown as inferred, never counted as sourced, and feeds no teacher/student pair. A mention is a
target only when it has no candidate at all, is not an unnamed or back-reference label and is not inherited. First rule to answer wins.

  father_of_previous      «أبيه/أبي»: the previous (nearer the compiler) mention's standing narrator has exactly one father row.
  name_own_registry       the name resolves to exactly one person among the narrators the same tradition's reports already name.
  same_surface_same_work  every source claim on this surface in this work (at least MIN_CLAIMED mentions) names one person.
  teacher_student_fit     the claims on this surface disagree, and the neighbours' teacher lists leave exactly one of them.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from typing import Callable, Iterable, Mapping, Sequence

MIN_CLAIMED = 3
SOURCE_BASES = frozenset({
    "source_index", "source_index_confirmed_by_text", "source_hadith_kg", "source_hadith_kg_confirmed_by_text",
    "source_riwayat", "source_riwayat_confirmed_by_text",
})
LABEL_KINDS = frozenset({"anonymous", "not_a_narrator", "derived_relation"})
FATHER_SURFACES = frozenset({"ابيه", "ابي", "ابوه", "ابى"})
AUTHORITY_ORDER = {"rawi": 0, "hadith-kg": 1, "riwayat": 2}

# mention row columns (export_postgres.py `mentions`), candidate row columns (`identity_rows`)
M_ID, M_CHAIN, M_HADITH, M_POSITION, M_SURFACE, M_NORMALIZED, M_KIND, M_NARRATOR, M_INHERITED = 0, 1, 2, 3, 4, 5, 10, 13, 20
C_ID, C_MENTION, C_HADITH, C_NARRATOR, C_BASIS, C_DETAIL = 0, 1, 2, 3, 4, 5


def _authority(narrator_id: str) -> str:
    return narrator_id.split(":")[1]


def _components(name: str, fold: Callable[[str], str]) -> list[str]:
    """Name split on «بن/ابن/بنت» into its components, folded, the article dropped from each head word."""
    parts: list[list[str]] = [[]]
    for token in fold(name).split():
        if token in ("بن", "ابن", "بنت"):
            parts.append([])
        else:
            parts[-1].append(token)
    return [" ".join(part).removeprefix("ال") for part in parts if part]


def surface_fits_name(surface: str, name: str, fold: Callable[[str], str]) -> bool:
    """A long written name (with its own nasab, not a laqab like «ابن X») must lie inside the target's name: a source claim
    that names a different man than the written words is not repeated onto other mentions."""
    tokens = [token.removeprefix("ال") for token in fold(surface).split() if token not in ("بن", "ابن", "بنت")]
    if len(tokens) < 3 or fold(surface).split()[0] in ("ابن", "ابو", "ابي", "ام", "اخو"):
        return True
    inside = {token.removeprefix("ال") for token in fold(name).split()}
    return all(token in inside for token in tokens)


def infer(mentions: Sequence[Sequence], identity_rows: Sequence[Sequence], *,
          work_of: Mapping[str, str], tradition_of: Mapping[str, str],
          narrator_name: Mapping[str, str], placeholder: Mapping[str, str | None], label_like: frozenset[str],
          person_key: Callable[[str], str], teacher_pairs: set[tuple[str, str]],
          fold: Callable[[str], str], candidate_id: Callable[[str, str, str], str],
          ) -> tuple[list[list], dict[str, Counter], list[list]]:
    """(new candidate rows, counts, per-row evidence list `[mention_id, basis, narrator_id, detail]`)."""
    counts: dict[str, Counter] = defaultdict(Counter)
    candidates_of: dict[str, list[tuple[str, str]]] = defaultdict(list)
    for row in identity_rows:
        candidates_of[row[C_MENTION]].append((row[C_NARRATOR], row[C_BASIS]))

    by_chain: dict[str, list[Sequence]] = defaultdict(list)
    for row in mentions:
        by_chain[row[M_CHAIN]].append(row)
    for chain in by_chain.values():
        chain.sort(key=lambda row: row[M_POSITION])

    def eligible(row: Sequence) -> bool:
        return (row[M_NARRATOR] is None and row[M_ID] not in candidates_of and row[M_KIND] not in LABEL_KINDS
                and not row[M_INHERITED])

    # Source claims per (work, surface): person key -> records, and the mentions that carry a claim.
    claim_people: dict[tuple[str, str], Counter] = defaultdict(Counter)
    claim_records: dict[tuple[str, str, str], Counter] = defaultdict(Counter)
    claimed_mentions: dict[tuple[str, str], int] = Counter()
    for row in mentions:
        claims = [(narrator, basis) for narrator, basis in candidates_of.get(row[M_ID], ())
                  if basis in SOURCE_BASES and not placeholder.get(narrator) and narrator not in label_like]
        if not claims:
            continue
        key = (work_of[row[M_HADITH]], str(row[M_NORMALIZED]))
        people = {person_key(narrator) for narrator, _ in claims}
        claimed_mentions[key] += 1
        for person in people:
            claim_people[key][person] += 1
        for narrator, _ in claims:
            claim_records[(*key, person_key(narrator))][narrator] += 1

    # Registry of a tradition: the people its own reports already name through a source.
    registry: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))   # tradition -> name key -> people
    for row in mentions:
        tradition = tradition_of[row[M_HADITH]]
        for narrator, basis in candidates_of.get(row[M_ID], ()):
            if basis in SOURCE_BASES and not placeholder.get(narrator) and narrator not in label_like and narrator in narrator_name:
                key = fold(narrator_name[narrator])
                if key and len(key.split()) >= 2:
                    registry[tradition][key].add(person_key(narrator))
    record_of_person: dict[str, dict[str, str]] = defaultdict(dict)   # tradition -> person -> a record
    for row in mentions:
        tradition = tradition_of[row[M_HADITH]]
        for narrator, basis in candidates_of.get(row[M_ID], ()):
            if basis in SOURCE_BASES and not placeholder.get(narrator):
                current = record_of_person[tradition].get(person_key(narrator))
                if current is None or AUTHORITY_ORDER.get(_authority(narrator), 9) < AUTHORITY_ORDER.get(_authority(current), 9):
                    record_of_person[tradition][person_key(narrator)] = narrator

    name_by_key = {fold(name): narrator for narrator, name in narrator_name.items() if fold(name)}
    components_cache: dict[str, list[str]] = {}

    def comps(narrator: str) -> list[str]:
        if narrator not in components_cache:
            components_cache[narrator] = _components(narrator_name.get(narrator, ""), fold)
        return components_cache[narrator]

    # Fathers: a narrator's father is the one record whose full name is the tail of his nasab (one holder), or the one teacher
    # whose first components are his father's and grandfather's.
    holders: dict[str, set[str]] = defaultdict(set)   # first-two-components key -> people (non-placeholder, with a nasab)
    for narrator, name in narrator_name.items():
        if placeholder.get(narrator) or narrator in label_like or _authority(narrator) in ("work", "imam"):
            continue
        parts = comps(narrator)
        if len(parts) >= 2:
            holders[" بن ".join(parts[:2])].add(narrator)
    teachers_of: dict[str, set[str]] = defaultdict(set)
    for student, teacher in teacher_pairs:
        teachers_of[student].add(teacher)

    father_cache: dict[str, str | None] = {}

    def father_of(narrator: str) -> tuple[str, str] | None:
        """(father record, evidence) when exactly one father fits, else None."""
        parts = comps(narrator)
        if len(parts) < 3:
            return None
        tail = parts[1:]
        found: dict[str, str] = {}
        for other in holders.get(" بن ".join(tail[:2]), ()):
            other_parts = comps(other)
            if other != narrator and other_parts[: len(tail)] == tail and other_parts[0] == tail[0]:
                found[person_key(other)] = min(found.get(person_key(other), other), other)  # sorted tie-break, not set order
        if not found:
            for teacher in teachers_of.get(person_key(narrator), ()):
                other_parts = comps(teacher)
                if len(other_parts) >= 2 and other_parts[0] == tail[0] and other_parts[1] == tail[1]:
                    found[person_key(teacher)] = min(found.get(person_key(teacher), teacher), teacher)
            evidence = "teacher whose name begins with his nasab"
        else:
            evidence = "full name equals his nasab"
        if len(found) != 1:
            return None
        return next(iter(found.values())), evidence

    new_rows: list[list] = []
    evidence_rows: list[list] = []

    def add(row: Sequence, basis: str, narrator: str, detail: str) -> None:
        new_rows.append([candidate_id(row[M_ID], basis, narrator), row[M_ID], row[M_HADITH], narrator, basis, detail, None, None, None])
        evidence_rows.append([row[M_ID], basis, narrator, detail])
        counts["added"][f"{tradition_of[row[M_HADITH]]}:{basis}"] += 1

    for chain in by_chain.values():
        for index, row in enumerate(chain):
            if not eligible(row):
                continue
            tradition = tradition_of[row[M_HADITH]]
            work = work_of[row[M_HADITH]]
            surface = str(row[M_NORMALIZED])
            counts["targets"][tradition] += 1

            # 3. His father, from the previous mention (nearer the compiler).
            if surface in FATHER_SURFACES and index > 0 and chain[index - 1][M_NARRATOR]:
                base = chain[index - 1][M_NARRATOR]
                found = father_of(base)
                if found:
                    father, evidence = found
                    add(row, "father_of_previous", father, f"father of «{chain[index - 1][M_SURFACE]}» ({base}): {evidence}")
                    continue
                counts["father_unresolved"][tradition] += 1
                counts["unresolved"][f"{tradition}:{surface}:father_not_single"] += 1
                continue

            if surface in FATHER_SURFACES:
                counts["unresolved"][f"{tradition}:{surface}:pronoun_without_identified_previous"] += 1
                continue

            # 1. The name names one person in the tradition's own registry (Sunni names are matched by the lexicon resolver).
            key = fold(row[M_SURFACE])
            people = registry[tradition].get(key) if tradition != "Sunni" else None
            if people and len(key.split()) >= 2:
                # A two-part name (ism + father) is distinctive only if no other person anywhere carries it (محمد بن الحسن).
                shared = len({person_key(holder) for holder in holders.get(" بن ".join(_components(row[M_SURFACE], fold)[:2]), ())}) > 1                     if len(_components(row[M_SURFACE], fold)) == 2 else False
                if len(people) == 1 and shared:
                    counts["name_common_two_part"][tradition] += 1
                    counts["unresolved"][f"{tradition}:{surface}:common_two_part_name"] += 1
                    continue
                if len(people) == 1:
                    person = next(iter(people))
                    add(row, "name_own_registry", record_of_person[tradition][person], f"one person in the {tradition} reports' own registry carries this name")
                    continue
                counts["name_ambiguous"][tradition] += 1

            # 2. The sources' own claims on this surface in this work.
            claimed = claim_people.get((work, surface))
            if claimed and claimed_mentions[(work, surface)] >= MIN_CLAIMED:
                # Two sources' records that no bridge links are not comparable (same rule as the contest check): the claims
                # disagree only when one registry names two people.
                per_registry: dict[str, list[str]] = defaultdict(list)
                for person in claimed:
                    per_registry[_authority(person)].append(person)
                if all(len(people_of) == 1 for people_of in per_registry.values()):
                    person = max((people_of[0] for people_of in per_registry.values()), key=lambda candidate: (claimed[candidate], candidate.startswith("narrator:rawi:"), candidate))  # ties: lexicon record, then id, never set order
                    record = claim_records[(work, surface, person)].most_common(1)[0][0]
                    if not surface_fits_name(row[M_SURFACE], narrator_name.get(record, ""), fold):
                        counts["unresolved"][f"{tradition}:{surface}:claim_contradicts_written_name"] += 1
                        continue
                    add(row, "same_surface_same_work", record,
                        f"all {claimed_mentions[(work, surface)]} sourced mentions of «{row[M_SURFACE]}» in this work name one person")
                    continue
                # 2b. The claims disagree: the neighbours' teacher lists may leave one.
                fits = []
                student = chain[index - 1][M_NARRATOR] if index > 0 else None
                teacher = chain[index + 1][M_NARRATOR] if index + 1 < len(chain) else None
                if student or teacher:
                    lexicon_people = [person for person in claimed if person.startswith("narrator:rawi:")]
                    if len(lexicon_people) > 1:
                        for person in lexicon_people:
                            if (teacher and (person, person_key(teacher)) in teacher_pairs) or (
                                    student and (person_key(student), person) in teacher_pairs):
                                fits.append(person)
                        if len(fits) == 1:
                            person = fits[0]
                            record = claim_records[(work, surface, person)].most_common(1)[0][0]
                            add(row, "teacher_student_fit", record,
                                f"of {len(lexicon_people)} lexicon people the sources name for «{row[M_SURFACE]}» here, only this one is linked "
                                "in the lexicon's teacher lists to the neighbouring narrator")
                            continue
                counts["claims_disagree_unresolved"][tradition] += 1
                counts["unresolved"][f"{tradition}:{surface}:claims_disagree"] += 1
                continue
            counts["unresolved"][f"{tradition}:{surface}:{'too_few_claims' if claimed else 'no_claims'}"] += 1
    return new_rows, counts, evidence_rows
