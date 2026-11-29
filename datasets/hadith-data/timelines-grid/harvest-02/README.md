# harvest-02

Second contact-grid batch (same shape as `../harvest-01/`). All rows are `candidate_only`; every row cites a passage in a checksummed text under `datasets/sources/external/` (see `MANIFEST.jsonl`).

- `citations.jsonl`: 50 (works/editions embedded). Each `quote_ar` / `quote_en` segment (joined by ` … `) was verified verbatim against the source file by `tools/build-rows.mjs` before the rows were written.
- `place_snapshots.jsonl`: Damascus, Jerusalem, Egypt, Khurasan (30, 86 AH), Makkah, Medina, Yemen (pre-Hijri, 9-11 AH), Iraq (pre-Hijri, 11-12, 16 AH).
- `narrator_residences.jsonl` / `narrator_affiliations.jsonl`: top-cited narrators from al-Mizzi, *Tahdhib al-Kamal* (OpenITI), cited by file line. Residence rows here are limited to roles the text states (`died`, `rihla_visit`); "settled in X" statements (e.g. Ma'mar in Yemen) are now `resided` rows in `../harvest-03-resided/`.
- `external_tradition_parallels.jsonl`: 9 comparative parallels; the hadith side was matched by Arabic text in production.
- `tools/`: fetch/extract/build scripts (run from a scratch directory; they read a local fetch cache). Load: `npx tsx --conditions=react-server src/scripts/db/load-timelines-grid.ts --dry-run --database production --dir datasets/hadith-data/timelines-grid/harvest-02`, then the same without `--dry-run` and with `--confirm-production`.
