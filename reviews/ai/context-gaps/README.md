---
type: reference
---

# Context gap-fill mission (Conduction)

Haiku workers fill narrator and place-period context through `gf.sh` (the gap-fill CLI); a Sonnet verifier lane
re-checks each row and runs `review`; gates refuse to finish while any packet field lacks an outcome or any citation
fails its quote check; the last wave re-runs the context-layer audit. Code and rules:
`src/scripts/db/context-gaps/AGENTS.md`.

| File | Role |
| --- | --- |
| `BRIEF-worker.md`, `BRIEF-verifier.md` | The instructions each agent reads (versioned). |
| `SOURCES.md` | Checksummed source index (OpenITI texts with author dates and OCR flags). |
| `gf.sh` | CLI wrapper bound to production. |
| `make_mission.py` | Builds `runs/<slug>/packets/*.jsonl` and `runs/<slug>/factory.json`. |
| `run_mission.py` | Runs the factory in-process (Conduction `FactoryRunner`), prints per-agent cost. |

Waves: `research` (one Haiku agent per task: 40 narrator packets, or one place × century topic) → `verify` (Sonnet,
one per 10 workers; gate: `check-run.ts`) → `audit` (gate: `audit-context-layers.ts`).

## Launch, resume, stop (subscription usage, resumable)

From `reviews/ai/context-gaps/` with `"C:\Program Files\Python312\python.exe" -X utf8`:

```
drive.py probe  --slug full-01                       # 0 = headroom on the claude.ai login; 75 = limited (prints resets_at)
drive.py start  --slug full-01 --scope all --batch 40 --chunk 8 --concurrency 4
drive.py resume --slug full-01                       # after an exit 75 / kill / reboot; skips finished work
drive.py status --slug full-01
drive.py stop   --slug full-01                       # graceful
```

Exit codes: 0 done, 75 usage limit (checkpointed), 3 stopped on request. A fresh session can use the project skill
`context-gaps-run`. `make_mission.py` / `run_mission.py` remain for one-shot factories (the pilots).

## Pilot (2026-11-30)

`runs/pilot-01` (gate failed as designed: topic tracks unsearched) and `runs/pilot-01b` (all gates passed). See the
session report for figures.
