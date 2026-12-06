"""The grading-coverage lane's rows become projection rows exactly as load-assessments.ts writes them (real lane file)."""
import gzip
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import assessment_lane  # noqa: E402

LANE = Path(__file__).resolve().parent.parent / "assessments" / "hadith_assessments.jsonl.gz"


class AssessmentLaneTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with gzip.open(LANE, "rt", encoding="utf-8") as handle:
            cls.source = [json.loads(line) for line in handle]
        cls.rows, cls.counts = assessment_lane.read_lane(LANE, {row["hadith_id"] for row in cls.source})

    def test_every_cited_lane_row_is_kept_with_its_review_state(self):
        self.assertEqual(self.counts["rows"], len(self.source))
        self.assertEqual({row[16] for row in self.rows}, {"candidate_only"})

    def test_a_hadith_outside_the_projection_is_dropped_and_counted(self):
        rows, counts = assessment_lane.read_lane(LANE, set())
        self.assertEqual((rows, counts["skipped_hadith_not_in_projection"]), ([], len(self.source)))

    def test_lane_row_replaces_the_projection_row_of_the_same_id_and_adds_new_ones(self):
        loaded = next(row for row in self.source if row["already_loaded"])
        base = [[loaded["id"]] + ["x"] * 15 + ["source_provided"]]
        merged, counts = assessment_lane.overlay(base, self.rows)
        self.assertEqual(counts["replaced"], 1)
        self.assertEqual(counts["added"], len(self.rows) - 1)
        self.assertEqual(next(row for row in merged if row[0] == loaded["id"])[16], "candidate_only")
        self.assertEqual(len(merged), len(self.rows))


if __name__ == "__main__":
    unittest.main()
