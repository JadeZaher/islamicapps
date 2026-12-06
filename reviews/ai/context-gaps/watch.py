"""Watchdog loop for the gap-fill runs: keeps them moving across usage windows and prints one event line per change.

Phases (each a drive.py slug) run concurrently, except AFTER dependencies; a phase is done when no task is pending/running and no failed task has
attempts left. Never resumes on API billing (probe exit 1 stops the loop). Never kills a driver.
Usage: python -X utf8 watch.py   (stop: create runs/WATCH-STOP)
"""
import json
import re
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
RUNS = HERE / "runs"
PYTHON = sys.executable
PHASES = {  # slug -> start args (used only when the ledger does not exist yet)
    "full-03": ["--scope", "all", "--batch", "3", "--chunk", "4", "--concurrency", "2", "--defer", "teachers_students"],
    "full-04-teachers": ["--scope", "all", "--batch", "2", "--chunk", "4", "--concurrency", "2", "--only", "teachers_students"],
    # Lifespan deferred from full-03 on 2026-12-03 (relation bounds need cross-entry reasoning; see BRIEF-worker §Lifespan).
    # Sonnet worker: Haiku verified only ~50% (owner, 2026-12-05).
    "full-05-lifespan": ["--scope", "all", "--batch", "2", "--chunk", "4", "--concurrency", "2", "--only", "lifespan", "--research-model", "sonnet"],
}
AFTER = {"full-04-teachers": "full-03"}  # slug -> slug that must be done first; all others run concurrently
AUDIT_EVERY = 6 * 3600
STALL_AFTER = 90 * 60
NO_WINDOW = 0x08000000  # CREATE_NO_WINDOW
STOP = RUNS / "WATCH-STOP"
STATE = RUNS / "watch-state.json"


def emit(message: str) -> None:
    print(f"[{datetime.now().strftime('%m-%d %H:%M')}] {message}", flush=True)


def drive(*args: str, timeout: int = 300) -> subprocess.CompletedProcess:
    return subprocess.run([PYTHON, "-X", "utf8", "drive.py", *args], cwd=HERE, capture_output=True, text=True, encoding="utf-8", timeout=timeout, creationflags=NO_WINDOW)


def ledger(slug: str) -> dict | None:
    path = RUNS / slug / "ledger.json"
    try:
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
    except json.JSONDecodeError:  # mid-write; read again next tick
        return None


def phase_done(data: dict) -> bool:
    cap = data["settings"]["max_attempts"]
    return all(t["status"] in ("verified", "researched") or (t["status"] == "failed" and t["attempts"] >= cap) for t in data["tasks"].values())


def counts(data: dict) -> dict:
    tally: dict = {}
    for task in data["tasks"].values():
        tally[task["status"]] = tally.get(task["status"], 0) + 1
    return tally


def alive(pid: int | None) -> bool:
    if not pid:
        return False
    out = subprocess.run(["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, text=True, creationflags=NO_WINDOW).stdout
    return str(pid) in out


def launch(slug: str, command: str, extra: list[str]) -> int:
    out = open(RUNS / f"{slug}.out", "a", encoding="utf-8")
    flags = NO_WINDOW | 0x00000200  # CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP: survives this loop; a hidden console its children share (DETACHED_PROCESS made every child pop a window)
    proc = subprocess.Popen([PYTHON, "-X", "utf8", "drive.py", command, "--slug", slug, *extra], cwd=HERE, stdout=out, stderr=subprocess.STDOUT, creationflags=flags)
    return proc.pid


def wait_for_headroom() -> bool:
    """Probe until the subscription has headroom. False = not on the subscription login: stop the loop."""
    while not STOP.exists():
        probe = drive("probe", "--slug", "full-03", timeout=180)
        if probe.returncode == 0:
            return True
        if probe.returncode == 1:
            emit("STOP: probe says not on the subscription login (API key in use); not resuming")
            return False
        reset = re.search(r'"resets_at":\s*"?([^",}]+)', probe.stdout)
        wait = 1800
        if reset and reset.group(1) not in ("null", "None"):
            try:
                at = datetime.fromisoformat(reset.group(1).replace("Z", "+00:00"))
                wait = max(120, int((at - datetime.now(timezone.utc)).total_seconds()) + 120)
            except ValueError:
                pass
        emit(f"usage limited; next probe in {wait // 60} min (resets_at {reset.group(1) if reset else '?'})")
        time.sleep(min(wait, 3600))
    return False


def audit() -> None:
    day = datetime.now().strftime("%Y-%m-%d-%H%M")
    target = REPO / ".omc" / "research" / f"context-layer-audit-watch-{day}.md"
    proc = subprocess.run(["node", "node_modules/tsx/dist/cli.mjs", "--conditions=react-server", "src/scripts/db/audit-context-layers.ts",
                           "--database", "production", "--confirm-production"], cwd=REPO, capture_output=True, text=True, encoding="utf-8", timeout=1800, creationflags=NO_WINDOW)
    target.write_text(proc.stdout, encoding="utf-8")
    wanted = ("residences, public-eligible", "affiliations, public-eligible", "Place snapshots, public-eligible", "Published historical events")
    cells = [l.strip("| ").split(" | ") for l in proc.stdout.splitlines() if l.startswith("| ")]
    found = [f"{c[0]}={c[1]}" for c in cells if len(c) >= 2 and any(w in c[0] for w in wanted)]
    emit(f"data-gap audit -> {target.name}: " + ("; ".join(found) or f"exit {proc.returncode}"))


def supervise(slug: str, state: dict) -> bool | None:
    """One tick for one phase: relaunch its driver if dead (never double-launch), report progress/stalls. True = phase done, None = stop loop."""
    data = ledger(slug)
    if data and phase_done(data):
        return True
    pids = state.setdefault("pids", {})
    if not alive(pids.get(slug)):
        if not wait_for_headroom():
            return None
        command, extra = ("resume", []) if data else ("start", PHASES[slug])
        pids[slug] = launch(slug, command, extra)
        emit(f"{command} {slug} (driver PID {pids[slug]})")
    data = ledger(slug) or {}
    now_counts = counts(data) if data else {}
    seen = state.setdefault("seen", {}).setdefault(slug, {})
    if now_counts != seen.get("counts"):
        seen.update(counts=now_counts, changed_at=time.time(), stall_reported=False)
        done = now_counts.get("verified", 0) + now_counts.get("researched", 0)
        if done // 50 != seen.get("reported_block", -1):  # one progress line per 50 finished tasks
            seen["reported_block"] = done // 50
            emit(f"{slug} progress: {now_counts}")
    elif time.time() - seen.get("changed_at", time.time()) > STALL_AFTER and not seen.get("stall_reported"):
        emit(f"WARN {slug}: no ledger change for {STALL_AFTER // 60} min (driver PID {pids.get(slug)} alive={alive(pids.get(slug))})")
        seen["stall_reported"] = True
    return False


def main() -> int:
    state = json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {}
    state.pop("adopted", None)  # legacy: the loop used to adopt a hand-started driver; pids are tracked in state["pids"] only
    emit("watch loop started")
    finished: set[str] = set()
    while not STOP.exists() and len(finished) < len(PHASES):
        for slug in PHASES:
            if slug in finished or STOP.exists():
                continue
            if AFTER.get(slug) and AFTER[slug] not in finished:
                continue
            result = supervise(slug, state)
            if result is None:
                return 1
            if result:
                finished.add(slug)
                emit(f"{slug} done: {counts(ledger(slug) or {'tasks': {}})}")
        if time.time() - state.get("last_audit", 0) > AUDIT_EVERY:
            state["last_audit"] = time.time()
            audit()
        STATE.write_text(json.dumps(state), encoding="utf-8")
        if len(finished) < len(PHASES):
            time.sleep(300)
    if STOP.exists():
        emit("watch loop stopped on request")
        return 3
    audit()
    emit("ALL PHASES DONE")
    return 0


if __name__ == "__main__":
    sys.exit(main())
