"""Rijal identifications: owner-requested identity corrections, each cited to a rijal work's own entry.

Usage: python -I datasets/hadith-data/pg_export/build_rijal_identifications.py [--rawis datasets/narrator-data/all_rawis.csv]
Reads chain-audit/sunni/identity-corrections-*.jsonl; writes rijal_identifications.json (pg_export/AGENTS.md §Rijal identifications).
Every row is validated and the build fails loudly on the first bad one: the source file is in a manifest, its bytes hash to
the manifest's SHA-256 and to the row's, the quote occurs in it (exactly, or with whitespace and `~~` folded: the rule of
src/scripts/db/context-gaps/sources.ts `checkQuote`), and the target is a lexicon row that is not a placeholder.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[2]
CORRECTIONS_GLOB = "identity-corrections-*.jsonl"
CORRECTIONS_DIR = HERE.parent / "chain-audit" / "sunni"
OUTPUT = HERE / "rijal_identifications.json"
DEFAULT_RAWIS = REPO_ROOT / "datasets" / "narrator-data" / "all_rawis.csv"
EXTERNAL_MANIFEST = "datasets/sources/external/MANIFEST.jsonl"
HISTORY_MANIFEST = "datasets/hadith-data/history/sources_manifest.json"
WEB_MANIFEST = "datasets/sources/web-captures/MANIFEST.jsonl"
MIN_QUOTE = 8
REQUIRED = ("mention_id", "hadith_id", "surface", "to_narrator_id", "source_file", "source_sha256", "locator", "quote_ar", "reason")
MENTION_ID = re.compile(r"^mention:(?P<record>[^:]+:[^:]+):(?P<branch>\d{4}):(?P<position>\d{4})$")


class RijalIdentificationError(ValueError):
    """A correction that cannot be cited: the build stops, nothing is written."""


def fold_whitespace(text: str) -> str:
    """Whitespace and OpenITI line-continuation (`~~`) folded to one space; the only normalisation a quote check allows."""
    return re.sub(r"[\s‎‏]+", " ", text.replace("~~", " ")).strip()


def load_manifest(root: Path) -> dict[str, str]:
    """{repo-relative path: SHA-256} over the external, history and web-capture manifests (later rows win)."""
    entries: dict[str, str] = {}
    external = root / EXTERNAL_MANIFEST
    if external.exists():
        for line in external.read_text(encoding="utf-8").splitlines():
            row = json.loads(line) if line.strip() else {}
            if isinstance(row.get("local_path"), str) and isinstance(row.get("sha256"), str):
                entries[row["local_path"]] = row["sha256"]
    history = root / HISTORY_MANIFEST
    if history.exists():
        for key, work in json.loads(history.read_text(encoding="utf-8")).items():
            for item in work.get("files", []):
                entries[f"datasets/sources/external/{key}/{item['file']}"] = item["sha256"]
    web = root / WEB_MANIFEST
    if web.exists():
        for line in web.read_text(encoding="utf-8").splitlines():
            row = json.loads(line) if line.strip() else {}
            if isinstance(row.get("local_path"), str) and isinstance(row.get("sha256"), str):
                entries[row["local_path"]] = row["sha256"]
    return entries


def load_narrators(rawis: Path) -> dict[str, str]:
    """{narrator id: placeholder reason ('' for a person)} for every lexicon row (the resolver's own placeholder rule)."""
    sys.path.insert(0, str(HERE.parent))
    import regen_unified_csvs as resolver_module  # noqa: E402 (the canonical resolver)
    with open(rawis, encoding="utf-8", errors="replace", newline="") as handle:
        return {f"narrator:rawi:{row['scholar_indx'].strip()}": resolver_module.registry_placeholder_reason(row["name"].strip())
                for row in csv.DictReader(handle) if row.get("scholar_indx", "").strip() and row.get("name", "").strip()}


def validate(row: dict, root: Path, manifest: dict[str, str], narrators: dict[str, str]) -> dict:
    """The output record for one correction, or RijalIdentificationError naming the mention and the failed check."""
    mention = row.get("mention_id", "?")

    def refuse(why: str) -> RijalIdentificationError:
        return RijalIdentificationError(f"{mention}: {why}")

    missing = [key for key in REQUIRED if not isinstance(row.get(key), str) or not row[key].strip()]
    if missing:
        raise refuse(f"missing {', '.join(missing)}")
    parsed = MENTION_ID.match(row["mention_id"])
    if not parsed or row["hadith_id"] != f"hadith:{parsed['record']}":
        raise refuse(f"mention_id does not belong to {row['hadith_id']}")
    source = row["source_file"]
    if source not in manifest:
        raise refuse(f"{source} is in no manifest")
    path = root / source
    if not path.exists():
        raise refuse(f"{source} is missing on disk")
    raw = path.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    if digest != manifest[source] or digest != row["source_sha256"]:
        raise refuse(f"checksum {digest} does not match the manifest ({manifest[source]}) and the row ({row['source_sha256']})")
    quote = row["quote_ar"].strip()
    if len(quote) < MIN_QUOTE:
        raise refuse(f"quote shorter than {MIN_QUOTE} characters")
    text = raw.decode("utf-8")
    if quote not in text and fold_whitespace(quote) not in fold_whitespace(text):
        raise refuse(f"quote not found in {source}")
    target = row["to_narrator_id"]
    if target not in narrators:
        raise refuse(f"{target} is not a lexicon row")
    if narrators[target]:
        raise refuse(f"{target} is a placeholder record ({narrators[target]})")
    return {
        "mention_id": row["mention_id"], "hadith_id": row["hadith_id"], "bundle_branch": int(parsed["branch"]),
        "bundle_position": int(parsed["position"]), "surface": row["surface"], "narrator_id": target,
        "replaces": row.get("from_narrator_id"), "detail": f"{row['locator']}: «{quote}»", "locator": row["locator"],
        "source_file": source, "source_sha256": digest, "reason": row["reason"], "requested_by": row.get("requested_by"),
    }


def build(rows: list[dict], root: Path, manifest: dict[str, str], narrators: dict[str, str]) -> list[dict]:
    """Validated records in (hadith, branch, position) order; two corrections for one mention position are refused."""
    out = [validate(row, root, manifest, narrators) for row in rows]
    keys = [(item["hadith_id"], item["bundle_branch"], item["bundle_position"]) for item in out]
    if len(set(keys)) != len(keys):
        raise RijalIdentificationError("two corrections name the same mention position")
    return sorted(out, key=lambda item: (item["hadith_id"], item["bundle_branch"], item["bundle_position"]))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--rawis", type=Path, default=DEFAULT_RAWIS)
    args = parser.parse_args()
    inputs = sorted(CORRECTIONS_DIR.glob(CORRECTIONS_GLOB))
    raws = [path.read_bytes() for path in inputs]
    rows = [json.loads(line) for raw in raws for line in raw.decode("utf-8").splitlines() if line.strip()]
    try:
        records = build(rows, REPO_ROOT, load_manifest(REPO_ROOT), load_narrators(args.rawis))
    except RijalIdentificationError as error:
        sys.exit(f"build_rijal_identifications: refused: {error}")
    OUTPUT.write_text(json.dumps({
        "meaning": "Identity corrections the owner requested, each cited to a rijal work's own entry (locator and quote). Basis "
                   "rijal_identification: machine-reviewed with a cited source, never verified by a reviewer.",
        "sources": [f"datasets/hadith-data/chain-audit/sunni/{path.name}" for path in inputs],
        "sources_sha256": [hashlib.sha256(raw).hexdigest() for raw in raws],
        "identifications": records,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(len(records))


if __name__ == "__main__":
    main()
