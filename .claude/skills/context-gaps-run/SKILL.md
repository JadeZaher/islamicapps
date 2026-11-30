---
name: context-gaps-run
description: 'Check, resume, summarise or stop the narrator context gap-fill run (Conduction, Claude subscription). Use when asked for the gap-fill run status, to resume or continue it after a usage limit, to see filled vs no_source_found per field and audit coverage, or to stop it. Triggers: "gap-fill run", "context gaps run", "resume the run", "run status", "stop the run".'
---

# Context gap-fill run

Everything lives in `reviews/ai/context-gaps/` (README, briefs, `drive.py`) and `src/scripts/db/context-gaps/`
(CLI, AGENTS.md). Run commands from that directory with `"C:\Program Files\Python312\python.exe" -X utf8`.
The slug of the full run is `full-01` unless the user names another (`ls reviews/ai/context-gaps/runs/`).

1. **Status**: `drive.py status --slug <slug>`: tasks by status (pending / running / researched / verified / failed),
   fields filled vs no_source_found, cost equivalent, `stopped` (reason + detail). Failed tasks past the attempt cap are
   listed; read their `errors` in `runs/<slug>/ledger.json` before retrying anything.
2. **Headroom**: `drive.py probe --slug <slug>`: one tiny haiku call on the claude.ai login. Exit 0 = ok;
   75 = usage limited (prints `resets_at`): do not resume before then; 1 = not on the subscription login (an API key is
   in use): stop and tell the user, never resume on API billing.
3. **Resume**: only after the probe exits 0. Background it and keep the task id:
   `drive.py resume --slug <slug>` (start from scratch only with `drive.py start --slug <slug> --scope all`).
   Exit 75 = it hit the usage window and checkpointed (normal: report the reset time); 3 = stopped on request;
   4 = pass done but some tasks failed (each gets one retry per session, up to 3 attempts: resume again later); 0 = done.
   Resume skips verified tasks, re-verifies researched ones, retries failed ones up to the cap; writes are idempotent.
4. **Stop**: `drive.py stop --slug <slug>`: the driver finishes the agents in flight, checkpoints and exits 3.
   Never kill processes by name; if a driver is truly stuck, kill its PID tree only.
5. **Coverage**: after a resume ends, re-run the audit and report the change in non-empty layers:
   `node node_modules/tsx/dist/cli.mjs --conditions=react-server src/scripts/db/audit-context-layers.ts --database production --confirm-production`
   (from the repo root; save to `.omc/research/context-layer-audit-<date>.md`).

Report: status counts, fields filled vs no_source_found, failed tasks with their first error, stop reason / reset
time, and audit coverage. Workers' rules (citations, tradition scoping, estimated lifespans) are in the briefs; do not
re-brief them from memory.
