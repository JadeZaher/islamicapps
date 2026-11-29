"""Inferred identity (owner rulings 2026-11-29): each rule on a tiny chain, and the cases that must stay candidates.

python -I datasets/hadith-data/pg_export/test_inferred_identity.py
"""
import unittest
from collections import defaultdict

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import inferred_identity as ii  # noqa: E402

FOLD = lambda text: " ".join(text.replace("أ", "ا").replace("إ", "ا").replace("ى", "ي").split())


def mention(mid, chain, hadith, position, surface, narrator=None, kind="unclassified"):
    row = [None] * 21
    row[0], row[1], row[2], row[3], row[4], row[5], row[10], row[13] = mid, chain, hadith, position, surface, FOLD(surface), kind, narrator
    return row


def cand(mid, narrator, basis):
    return [f"c:{mid}:{narrator}", mid, "h", narrator, basis, None, None, None, None]


def run(mentions, candidates, *, names, tradition="Sunni", pairs=(), placeholder=None):
    hadiths = {m[2] for m in mentions}
    new, counts, _ = ii.infer(
        mentions, candidates, work_of={h: "w" for h in hadiths}, tradition_of={h: tradition for h in hadiths},
        narrator_name=names, placeholder=placeholder or {}, label_like=frozenset(), person_key=lambda n: n,
        teacher_pairs=set(pairs), fold=FOLD, candidate_id=lambda m, b, n: f"{m}:{b}:{n}")
    return {(row[1], row[4], row[3]) for row in new}


class InferredIdentity(unittest.TestCase):
    def claimed(self, surface, narrator, count=3):
        mentions = [mention(f"m{i}", f"c{i}", f"h{i}", 0, surface, kind="person") for i in range(count)]
        return mentions, [cand(f"m{i}", narrator, "source_riwayat") for i in range(count)]

    def test_same_surface_same_work_needs_agreement_and_enough_claims(self):
        mentions, candidates = self.claimed("شعبة", "narrator:rawi:1")
        gap = mention("gap", "cg", "hg", 0, "شعبة")
        names = {"narrator:rawi:1": "شعبة بن الحجاج"}
        self.assertEqual(run(mentions + [gap], candidates, names=names), {("gap", "same_surface_same_work", "narrator:rawi:1")})
        self.assertEqual(run(mentions[:2] + [gap], candidates[:2], names=names), set())      # two claims are too few
        mentions[2][13:14] = [None]
        other = candidates[:2] + [cand("m2", "narrator:rawi:2", "source_riwayat")]            # one registry names two people
        self.assertEqual(run(mentions + [gap], other, names={**names, "narrator:rawi:2": "شعبة بن دينار"}), set())

    def test_claim_that_contradicts_the_written_name_is_not_repeated(self):
        mentions, candidates = self.claimed("اسماعيل ابن ابي خالد", "narrator:rawi:1")
        gap = mention("gap", "cg", "hg", 0, "اسماعيل ابن ابي خالد")
        self.assertEqual(run(mentions + [gap], candidates, names={"narrator:rawi:1": "اسماعيل بن هرمز"}), set())

    def test_teacher_student_fit_picks_the_one_candidate_the_neighbour_links(self):
        mentions, candidates = [], []
        for i, person in enumerate(("narrator:rawi:1", "narrator:rawi:2", "narrator:rawi:1")):
            mentions.append(mention(f"m{i}", f"c{i}", f"h{i}", 0, "سفيان", kind="person"))
            candidates.append(cand(f"m{i}", person, "source_index"))
        chain = [mention("s", "cx", "hx", 0, "زهير", "narrator:rawi:9", "person"), mention("gap", "cx", "hx", 1, "سفيان"),
                 mention("t", "cx", "hx", 2, "الزهري", "narrator:rawi:8", "person")]
        names = {"narrator:rawi:1": "سفيان بن عيينة", "narrator:rawi:2": "سفيان الثوري"}
        got = run(mentions + chain, candidates, names=names, pairs={("narrator:rawi:9", "narrator:rawi:1"), ("narrator:rawi:1", "narrator:rawi:8")})
        self.assertEqual(got, {("gap", "teacher_student_fit", "narrator:rawi:1")})
        both = {("narrator:rawi:9", "narrator:rawi:1"), ("narrator:rawi:9", "narrator:rawi:2")}
        self.assertEqual(run(mentions + chain, candidates, names=names, pairs=both), set())   # two fit: stay a candidate set

    def test_father_of_previous(self):
        names = {"narrator:rawi:1": "علقمة بن وائل بن حجر", "narrator:rawi:2": "وائل بن حجر", "narrator:rawi:3": "وائل بن حجر الحضرمي"}
        chain = [mention("a", "c", "h", 0, "علقمة بن وائل", "narrator:rawi:1", "person"), mention("gap", "c", "h", 1, "أبيه")]
        self.assertEqual(run(chain, [], names={k: v for k, v in names.items() if k != "narrator:rawi:3"}), {("gap", "father_of_previous", "narrator:rawi:2")})
        self.assertEqual(run(chain, [], names={**names, "narrator:rawi:4": "وائل بن حجر"}), set())  # two fathers fit: nothing

    def test_name_in_own_registry_only_when_one_person_and_not_a_common_two_part_name(self):
        shown = [mention("m1", "c1", "h1", 0, "علي بن محمد بن سعد", kind="person"), mention("m2", "c2", "h2", 0, "محمد بن الحسن", kind="person")]
        candidates = [cand("m1", "narrator:riwayat:1", "source_riwayat"), cand("m2", "narrator:riwayat:2", "source_riwayat")]
        gaps = [mention("g1", "cg1", "hg1", 0, "علي بن محمد بن سعد"), mention("g2", "cg2", "hg2", 0, "محمد بن الحسن")]
        names = {"narrator:riwayat:1": "علي بن محمد بن سعد", "narrator:riwayat:2": "محمد بن الحسن",
                 "narrator:rawi:7": "محمد بن الحسن الشيباني", "narrator:rawi:8": "محمد بن الحسن بن زياد"}
        self.assertEqual(run(shown + gaps, candidates, names=names, tradition="Imami"), {("g1", "name_own_registry", "narrator:riwayat:1")})
        self.assertEqual(run(shown + gaps, candidates, names=names, tradition="Sunni"), set())  # Sunni names go through the lexicon resolver

    def test_labels_and_identified_mentions_are_never_targets(self):
        mentions, candidates = self.claimed("شعبة", "narrator:rawi:1")
        rows = [mention("anon", "ca", "ha", 0, "شعبة", kind="anonymous"), mention("known", "ck", "hk", 0, "شعبة", "narrator:rawi:5", "person")]
        self.assertEqual(run(mentions + rows, candidates, names={"narrator:rawi:1": "شعبة بن الحجاج"}), set())


if __name__ == "__main__":
    unittest.main()
