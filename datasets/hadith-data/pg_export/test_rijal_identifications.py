"""Rijal identifications (build_rijal_identifications.py, external_identity.RIJAL_BASIS): the build refuses what it cannot cite,
the projection lets a cited correction stand over the index it corrects, and the Muslim mention beside it is untouched.

Run: python -I datasets/hadith-data/pg_export/test_rijal_identifications.py
"""

import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent), str(HERE.parent / "reconciled")]
import build_rijal_identifications as brid  # noqa: E402
import chain_builder as cb  # noqa: E402
import external_identity as xid  # noqa: E402
from chain_chronology import Lifespan, contest_chain  # noqa: E402

TAQRIB = "datasets/sources/external/taqrib.completed"
QUOTE = "سلمان أبو حازم الأشجعي الكوفي ثقة من الثالثة"
SOURCE_TEXT = "### | entry\n# سلمان أبو حازم الأشجعي\n~~ الكوفي ثقة من الثالثة مات على رأس المائة\n"


def correction(sha: str, **overrides) -> dict:
    row = {"mention_id": "mention:k6:3312:0000:0004", "hadith_id": "hadith:k6:3312", "surface": "أبا حازم",
           "from_narrator_id": "narrator:rawi:11172", "to_narrator_id": "narrator:rawi:11349", "source_file": TAQRIB,
           "source_sha256": sha, "locator": "Taqrib entry 2479", "quote_ar": QUOTE, "reason": "died before him",
           "requested_by": "owner 2026-12-06"}
    row.update(overrides)
    return row


class BuildRefusals(unittest.TestCase):
    """One real file in a scratch tree; each row of the table breaks exactly one citation rule."""

    @classmethod
    def setUpClass(cls):
        cls.scratch = tempfile.TemporaryDirectory()
        cls.root = Path(cls.scratch.name)
        (cls.root / TAQRIB).parent.mkdir(parents=True)
        (cls.root / TAQRIB).write_bytes(SOURCE_TEXT.encode("utf-8"))
        cls.sha = hashlib.sha256(SOURCE_TEXT.encode("utf-8")).hexdigest()
        cls.manifest = {TAQRIB: cls.sha}
        cls.narrators = {"narrator:rawi:11349": "", "narrator:rawi:11172": "", "narrator:rawi:7": "bare_single_token_name"}

    @classmethod
    def tearDownClass(cls):
        cls.scratch.cleanup()

    def test_a_cited_correction_applies_with_its_quote_across_a_continuation_line(self):
        [record] = brid.build([correction(self.sha)], self.root, self.manifest, self.narrators)
        self.assertEqual((record["hadith_id"], record["bundle_branch"], record["bundle_position"]), ("hadith:k6:3312", 0, 4))
        self.assertEqual((record["narrator_id"], record["replaces"]), ("narrator:rawi:11349", "narrator:rawi:11172"))
        self.assertEqual(record["detail"], f"Taqrib entry 2479: «{QUOTE}»")

    def test_what_it_cannot_cite_fails_the_build(self):
        cases = [
            ("quote absent from the file", correction(self.sha, quote_ar="سلمان أبو حازم الأعرج المدني ثقة")),
            ("row checksum differs", correction("0" * 64)),
            ("file not in a manifest", correction(self.sha, source_file="datasets/sources/external/other.completed")),
            ("target absent from the lexicon", correction(self.sha, to_narrator_id="narrator:rawi:99999999")),
            ("target is a placeholder", correction(self.sha, to_narrator_id="narrator:rawi:7")),
            ("mention of another report", correction(self.sha, hadith_id="hadith:k6:3313")),
            ("quote too short to anchor", correction(self.sha, quote_ar="ثقة")),
        ]
        for name, row in cases:
            with self.subTest(name), self.assertRaises(brid.RijalIdentificationError):
                brid.build([row], self.root, self.manifest, self.narrators)

    def test_a_file_changed_after_it_was_registered_fails_the_build(self):
        stale = {TAQRIB: "1" * 64}
        with self.assertRaisesRegex(brid.RijalIdentificationError, "checksum"):
            brid.build([correction(self.sha)], self.root, stale, self.narrators)

    def test_two_corrections_for_one_position_fail_the_build(self):
        with self.assertRaisesRegex(brid.RijalIdentificationError, "same mention position"):
            brid.build([correction(self.sha), correction(self.sha)], self.root, self.manifest, self.narrators)


class OwnerRequestedRows(unittest.TestCase):
    """The committed file is the real input, built against the real manifest and lexicon."""

    def test_the_three_requested_corrections_and_nothing_beside_them(self):
        lookup = cb.load_rijal_identifications()
        self.assertEqual(sorted((h, b, p, item["narrator_id"]) for (h, (b, p)), item in lookup.items()),
                         [("hadith:k6:12163", 0, 1, "narrator:rawi:20278"), ("hadith:k6:3312", 0, 1, "narrator:rawi:20278"),
                          ("hadith:k6:3312", 0, 4, "narrator:rawi:11349")])
        # The Muslim mention already on Salman al-Ashja'i is not corrected: no row, so the projection never touches it.
        self.assertNotIn(("hadith:k6:12163", (0, 4)), lookup)

    def test_the_committed_file_is_what_the_build_produces(self):
        rows = [json.loads(line) for path in sorted(brid.CORRECTIONS_DIR.glob(brid.CORRECTIONS_GLOB))
                for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
        built = brid.build(rows, brid.REPO_ROOT, brid.load_manifest(brid.REPO_ROOT), brid.load_narrators(brid.DEFAULT_RAWIS))
        self.assertEqual(built, json.loads(brid.OUTPUT.read_text(encoding="utf-8"))["identifications"])


class Standing(unittest.TestCase):
    SALAMA, SALMAN = "narrator:rawi:11172", "narrator:rawi:11349"

    def candidates(self, *, rijal: bool, placeholder: str | None = None) -> list[xid.Candidate]:
        found = [xid.Candidate(self.SALAMA, "source_index_confirmed_by_text"), xid.Candidate(self.SALMAN, "source_index")]
        if rijal:
            found.append(xid.Candidate(self.SALMAN, xid.RIJAL_BASIS, "Taqrib entry 2479: «…»", placeholder=placeholder))
        return found

    def test_a_cited_correction_stands_over_a_contested_index(self):
        keys = xid.PersonKeys()
        self.assertIsNone(xid.standing_identity(self.candidates(rijal=False), keys))        # contested: nothing stands
        self.assertEqual(xid.standing_identity(self.candidates(rijal=True), keys), (self.SALMAN, "rijal_identification"))

    def test_it_stands_over_an_edition_note_and_never_on_a_placeholder(self):
        edition = xid.Candidate(self.SALAMA, xid.EDITION_BASIS, "vol. 1, p. 2")
        self.assertEqual(xid.standing_identity([edition, *self.candidates(rijal=True)], xid.PersonKeys())[1], "rijal_identification")
        self.assertEqual(xid.standing_identity([edition, *self.candidates(rijal=True, placeholder="kunya_only_name")],
                                               xid.PersonKeys())[1], "edition_identification")

    def test_the_muslim_mention_without_a_correction_keeps_its_identity(self):
        muslim = [xid.Candidate(self.SALMAN, "source_index_confirmed_by_text")]
        self.assertEqual(xid.standing_identity(muslim, xid.PersonKeys()), (self.SALMAN, "source_index_confirmed_by_text"))

    def test_the_chronology_guard_still_withholds_an_impossible_pair(self):
        # A correction naming a teacher who died before his student was born is withheld like any standing identity.
        ids = ["student", self.SALMAN]
        contest = contest_chain(ids, {"student": Lifespan(200, 260), self.SALMAN: Lifespan(None, 150)})
        self.assertIn(1, contest.withheld)


if __name__ == "__main__":
    unittest.main()
