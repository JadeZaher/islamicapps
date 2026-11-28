"""Reviewer set for the fix store's held queue (queue.json `held`): one packet item per held fix, from the readers' own packets and outputs.

    python -B -X utf8 reviewer/build_held_queue_set.py            (from chain-reader/; writes reviewer/review-held-queue/)

The tranche `held/` sets list agreed readings by triage; this set lists the FIXES the store holds now (any source: batch 001, tranches, rereads), so
chain-review-record.ts can record each review against its fix. The stored chain shown to the reviewer comes from the fix's submission base. Nothing runs a model.
"""

from __future__ import annotations

import glob
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import build_review_packets as v1  # noqa: E402
import build_review_packets_v1_1 as b  # noqa: E402

ROOT = b.ROOT
OUT = HERE / "review-held-queue"


def source_dir(reading_id: str) -> Path | None:
    """The packet folder holding this reading id (the newest wins: rereads supersede tranche readings)."""
    candidates = []
    for packet_file in glob.glob(str(ROOT / "**" / "packets" / "packet-*.jsonl"), recursive=True):
        if reading_id.encode() in Path(packet_file).read_bytes():
            candidates.append(Path(packet_file).parent.parent)
    reread = [c for c in candidates if "reread" in str(c)]
    return (sorted(reread) or sorted(candidates) or [None])[-1]


def load_data(source: Path) -> dict:
    packets = {}
    for path in sorted((source / "packets").glob("packet-*.jsonl")):
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                row = json.loads(line)
                packets[row["id"]] = row
    triage = next((c for c in (source / "triage-v3_4", source / "triage-v3_3", source / "triage-v3_2", source / "triage") if (c / "triage.tsv").is_file()), None)
    if triage is None and source.name == "batch-001":
        triage = ROOT / "v3_3" / "batch-001" / "triage"
    rows = {row["id"]: row for row in v1.tsv(triage / "triage.tsv")} if triage else {}
    return {"source": source, "triage": triage or source, "packets": packets, "rows": rows, "reports": {}}


def main() -> int:
    store = b.FIX_STORE
    queue = json.loads((store / "queue.json").read_text(encoding="utf-8"))
    states = {x["fix_id"]: x for x in json.loads((store / "state.json").read_text(encoding="utf-8"))["fixes"]}
    submissions = {}
    for path in sorted((store / "submissions").glob("*.jsonl")):
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                row = json.loads(line)
                submissions[row["submission_id"]] = row
    cache: dict[str, dict] = {}
    chosen, private_extra, skipped = [], {}, []
    for entry in queue["held"]:
        state = states[entry["fix_id"]]
        sub = submissions[state["representative_submission_id"]]
        reading_id = sub["reading"]["id"]
        source = source_dir(reading_id)
        if source is None:
            skipped.append({"fix_id": state["fix_id"], "reading_id": reading_id, "why": "no packet folder holds this reading"})
            continue
        data = cache.setdefault(str(source), load_data(source))
        if reading_id not in data["packets"]:
            skipped.append({"fix_id": state["fix_id"], "reading_id": reading_id, "why": "not in packets"})
            continue
        stored = [{"branch": chain.get("branch"), "surfaces": [m["surface_ar"] for m in chain["mentions"]]} for chain in sub["base"]["chains"]]
        data["reports"][reading_id] = {"hadith_id": state["hadith_id"], "stored_chains": stored}
        chosen.append((reading_id, "held", tuple(state["holds"]), data))
    salt = v1.salt_for(OUT)
    mapping = v1.opaque_ids([r for r, *_ in chosen], salt)
    items = []
    for reading_id, status, codes, data in chosen:
        item, private = b.make_item(mapping[reading_id], reading_id, data, status, codes)
        items.append((item, private))
    not_clearable_count = sum(1 for _, r in items if r["not_clearable"])
    items = v1.shuffled([pair for pair in items if not pair[1]["not_clearable"]], salt)   # a non-clearable hold stands whatever a review says: those are not sent
    v1.write_id_map(OUT, salt, mapping)
    prompt = b.prompt_record()
    doc = b.write_batch(OUT, items, "review-held-queue", prompt, "D: the fix store's held queue (queue.json held), one item per held fix", extra_private=
                        {"source": "queue.json held", "skipped": skipped, "not_clearable_left_out": not_clearable_count})
    print(json.dumps({"items": len(items), "jobs": len(doc["jobs"]), "skipped": skipped,
                      "not_clearable_left_out": not_clearable_count}, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
