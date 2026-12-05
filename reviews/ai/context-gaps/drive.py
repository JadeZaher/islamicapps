"""Failsafe, resumable driver for the context gap-fill run (see README.md beside this file).

The run is a durable ledger of tasks keyed by task id (each = fixed packet ids). Work proceeds in small chunks, each one
Conduction factory (haiku research -> verifier lane). Between chunks the ledger is checkpointed. A usage/rate limit
(Conduction types it `UsageLimit` and raises CONDUCTION_USAGE_LIMIT_FLAG) stops the run cleanly with exit 75; the
next `resume` skips finished tasks and retries failed ones up to --max-attempts. Writes are idempotent (natural keys)
and workers skip fields that already have an outcome, so a re-run never duplicates rows.

  python -X utf8 drive.py start  --slug full-01 [--scope all|pilot|packets:ID,ID] [--batch 40] [--chunk 8]
  python -X utf8 drive.py resume --slug full-01
  python -X utf8 drive.py status --slug full-01 [--json]
  python -X utf8 drive.py stop   --slug full-01          (graceful: finishes the current agents, then exits)
  python -X utf8 drive.py prioritize --slug full-01 [--spec priority.json]   (rank open tasks; see apply_priority)
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, r"C:\Users\atooz\Programming\conduction")
sys.path.insert(0, str(Path(__file__).resolve().parent))
from make_mission import (  # noqa: E402
    BASH_ALLOW, HERE, NODE, PILOT_NARRATORS, PILOT_TOPIC, REPO, TSX, load, verifier_brief, worker_brief,
)

EXIT_USAGE_LIMIT = 75  # EX_TEMPFAIL: try again after the usage window resets
EXIT_STOPPED = 3
EXIT_RETRYABLE = 4  # pass done; some tasks failed and will be retried by the next resume
DB_ARGS = ["--database", "gapfill"]


def now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class Ledger:
    """runs/<slug>/ledger.json, written atomically after every state change."""

    def __init__(self, slug: str):
        self.dir = HERE / "runs" / slug
        self.path = self.dir / "ledger.json"
        self.data = json.loads(self.path.read_text(encoding="utf-8")) if self.path.exists() else None

    def save(self) -> None:
        temp = self.path.with_suffix(".tmp")
        temp.write_text(json.dumps(self.data, indent=1, ensure_ascii=False), encoding="utf-8")
        os.replace(temp, self.path)

    def event(self, kind: str, **detail) -> None:
        self.data.setdefault("events", []).append({"at": now(), "kind": kind, **detail})
        self.save()


def build_tasks(scope: str, batch: int, defer: frozenset = frozenset(), only: frozenset = frozenset()) -> list[dict]:
    """--defer drops fields to a later pass; --only keeps just those fields. Packets left with no gaps are skipped."""
    def keep(row: dict) -> dict:
        gaps = {k: v for k, v in (row.get("gaps") or {}).items() if k not in defer and (not only or k in only)}
        return {**row, "gaps": gaps}
    narrators = {row["packet_id"]: r for row in load("narrators.jsonl") if (r := keep(row))["gaps"]}
    topics = {row["key"]: row for row in load("topics.jsonl")}
    strip = lambda topic: {k: v for k, v in topic.items() if k != "packets"}  # noqa: E731
    if scope == "pilot":
        chosen = [narrators[pid] for pid in PILOT_NARRATORS]
        return [{"id": "nar-0001", "kind": "narrators", "rows": chosen[:6]}, {"id": "nar-0002", "kind": "narrators", "rows": chosen[6:]},
                {"id": "topic-0001", "kind": "topic", "rows": [strip(topics[PILOT_TOPIC])]}]
    if scope.startswith("packets:"):
        ids = scope.split(":", 1)[1].split(",")
        rows = [narrators[pid] for pid in ids if pid in narrators]
        tasks = [{"id": f"nar-{i // batch + 1:04d}", "kind": "narrators", "rows": rows[i:i + batch]} for i in range(0, len(rows), batch)]
        return tasks + [{"id": f"topic-{i + 1:04d}", "kind": "topic", "rows": [strip(topics[key])]} for i, key in enumerate(ids) if key in topics]
    ordered = list(narrators.values())  # public first, by public mentions (export order)
    tasks = [{"id": f"nar-{i // batch + 1:04d}", "kind": "narrators", "rows": ordered[i:i + batch]} for i in range(0, len(ordered), batch)]
    if only:  # a field-only pass is narrators only; topics belong to the main pass
        return tasks
    return tasks + [{"id": f"topic-{i + 1:04d}", "kind": "topic", "rows": [strip(topic)]} for i, topic in enumerate(topics.values())]


def apply_priority(ledger: Ledger, spec: dict) -> dict:
    """Write task["priority"] (lower runs first; unset = 99) from a spec; run() sorts open tasks by it, stably.

    spec: {"places": [name fragments, ranked], "place_max_century": 4, "centuries": [2, 3], "tradition_first": "Imami"}.
    Ranks: 0 place_period topics of the listed places (spec order, then century); 1 century_tracks topics of the listed centuries;
    2 narrator tasks holding a tradition_first packet; 3 everything else. Existing order is kept inside a rank."""
    topics = {row["key"]: row for row in load("topics.jsonl")}
    tradition = (spec.get("tradition_first") or "").lower()
    narrator_tradition = {row["packet_id"]: any(tradition == t.lower() for t in row.get("traditions") or []) for row in load("narrators.jsonl")} if tradition else {}
    places = [p.lower() for p in spec.get("places", [])]
    max_century = spec.get("place_max_century", 99)
    tally: dict = {}
    for tid, task in ledger.data["tasks"].items():
        rank = 3.0
        if task["kind"] == "topic":
            topic = topics.get(task["packets"][0], {})
            name = f"{topic.get('place_name') or ''} {topic.get('place_text') or ''}".lower()
            hit = next((i for i, p in enumerate(places) if re.search(r"\b" + re.escape(p) + r"\b", name)), None)
            if topic.get("kind") == "place_period" and hit is not None and topic["century"] <= max_century and "→" not in name:
                rank = (hit * 10 + topic["century"]) / 1000  # fractional part orders place, then century
            elif topic.get("kind") == "century_tracks" and topic["century"] in spec.get("centuries", []):
                rank = 1 + topic["century"] / 1000
        elif any(narrator_tradition.get(pid) for pid in task["packets"]):
            rank = 2
        task["priority"] = rank
        tally[int(rank)] = tally.get(int(rank), 0) + 1
    ledger.event("prioritized", spec=spec, ranks=tally)
    return tally


def start(args) -> int:
    ledger = Ledger(args.slug)
    if ledger.data is not None:
        print(f"run {args.slug} exists; use resume", file=sys.stderr)
        return 2
    ledger.dir.mkdir(parents=True, exist_ok=True)
    packet_dir = ledger.dir / "packets"
    packet_dir.mkdir(exist_ok=True)
    tasks = {}
    split = lambda v: frozenset(f for f in (v or "").split(",") if f)  # noqa: E731
    for task in build_tasks(args.scope, args.batch, split(args.defer), split(args.only)):
        path = packet_dir / f"{task['id']}.jsonl"
        path.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in task["rows"]), encoding="utf-8")
        tasks[task["id"]] = {"kind": task["kind"], "file": str(path), "packets": [row.get("packet_id") or row.get("key") for row in task["rows"]],
                             "status": "pending", "attempts": 0, "verified": False, "errors": []}
    ledger.data = {"slug": args.slug, "created": now(), "settings": {"chunk": args.chunk, "max_attempts": args.max_attempts,
                   "concurrency": args.concurrency, "defer": args.defer, "only": args.only, "research_model": args.research_model, "verify_model": args.verify_model},
                   "tasks": tasks, "stopped": None}
    ledger.event("created", tasks=len(tasks), scope=args.scope)
    return run(ledger)


def check_task(slug: str, task: dict) -> dict:
    """Per-task completeness from the database (check-run on the task's packet file)."""
    proc = subprocess.run([NODE, TSX, str(REPO / "src/scripts/db/context-gaps/check-run.ts"), "--run", slug, "--packets", task["file"], *DB_ARGS],
                          cwd=REPO, capture_output=True, text=True, encoding="utf-8", timeout=600)
    try:
        return json.loads(proc.stdout.strip().splitlines()[-1])
    except (IndexError, json.JSONDecodeError):
        return {"ok": False, "missing_outcomes": ["check-run failed: " + (proc.stderr or proc.stdout)[-300:]]}


def agent_results(run_root: Path, prefix: str) -> dict:
    """worker -> {error type, cost}, from the factory's wave logs (events are wrapped under "event")."""
    results = {}
    for log in run_root.glob(f"{prefix}*/run*.jsonl"):
        for line in log.read_text(encoding="utf-8").splitlines():
            event = json.loads(line).get("event", {})
            if event.get("type") == "agent.responded":
                payload = event.get("payload") or {}
                name = payload.get("worker")
                if name and name != "host":
                    error = payload.get("error") or {}
                    results[name] = {"error": error.get("type"), "message": str(error.get("message") or "")[:200], "cost": float(payload.get("cost_usd") or 0)}
    return results


def run(ledger: Ledger) -> int:
    from agentgraph.factory import FactoryRunner, FactorySpec, FactoryWave  # noqa: E402
    from agentgraph.manifest import ensure_agentgraph_gitignore  # noqa: E402

    settings, slug = ledger.data["settings"], ledger.data["slug"]
    stop_file = ledger.dir / "STOP"
    limit_flag = ledger.dir / "USAGE_LIMIT"
    os.environ["CONDUCTION_USAGE_LIMIT_FLAG"] = str(limit_flag)
    os.environ["CONDUCTION_SUBSCRIPTION_ONLY"] = "1"
    os.environ["CONDUCTION_STRICT_MCP"] = "1"  # workers load no user MCP servers (memory: one railway/postgres trio per worker otherwise)
    for key in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
        os.environ.pop(key, None)  # subscription login only, never API billing
    limit_flag.unlink(missing_ok=True)
    stop_file.unlink(missing_ok=True)
    ensure_agentgraph_gitignore(str(REPO))
    ledger.data["stopped"] = None
    ledger.event("resumed")
    cap = settings["max_attempts"]
    tried: set[str] = set()  # one try per task per session: a failing task never loops inside one session
    while True:
        tasks = ledger.data["tasks"]
        fresh = [tid for tid, t in tasks.items() if t["status"] in ("pending", "researched") and tid not in tried]
        retry = [tid for tid, t in tasks.items() if t["status"] == "failed" and t["attempts"] < cap and tid not in tried]
        rank = lambda tid: tasks[tid].get("priority", 99)  # noqa: E731  (sorted() is stable: ledger order holds within a rank)
        open_tasks = sorted(fresh, key=rank) + sorted(retry, key=rank)  # new work first; failed tasks get one retry per session, after it
        if not open_tasks:
            result = summary(ledger)
            retryable = [tid for tid, t in tasks.items() if t["status"] == "failed" and t["attempts"] < cap]
            ledger.event("pass_finished", retryable=len(retryable))
            print(json.dumps(result))
            return EXIT_RETRYABLE if retryable else 0
        chunk = open_tasks[: settings["chunk"]]
        tried.update(chunk)
        agents, verify_groups = [], []
        for tid in chunk:
            task = ledger.data["tasks"][tid]
            if task["status"] != "researched":  # researched-but-unverified tasks only need the verifier
                agents.append({"name": tid, "brief": worker_brief(slug, tid, task["file"], task["kind"]), "tools": ["Bash", "Read", "Grep", "Glob"],
                               "bash_allow": BASH_ALLOW, "sdk": "claude", "model": settings["research_model"]})
            task["status"] = "running"
            task["attempts"] += 1
        verify_groups = [chunk[i:i + 10] for i in range(0, len(chunk), 10)]
        verifiers = [{"name": f"verify-{tids[0]}", "brief": verifier_brief(slug, f"verify-{tids[0]}", tids, 1.0), "tools": ["Bash", "Read", "Grep", "Glob"],
                      "bash_allow": BASH_ALLOW, "sdk": "claude", "model": settings["verify_model"]} for tids in verify_groups]
        ledger.event("chunk_started", tasks=chunk)
        waves = []
        if agents:
            waves.append(FactoryWave(slug="research", agents=agents, gate={}, synthesis=None, max_turns=120, max_concurrency=settings["concurrency"], tools=[], inherit=None))
        waves.append(FactoryWave(slug="verify", agents=verifiers, gate={}, synthesis=None, max_turns=150, max_concurrency=settings["concurrency"], tools=[], inherit=None))
        spec = FactorySpec(slug=f"context-gaps-{slug}", waves=waves, description=f"{slug} chunk {chunk[0]}..{chunk[-1]}", orchestrator=None)
        factory_run_id = f"context-gaps-{slug}-{int(time.time())}"
        stop_when = lambda: stop_file.exists() or limit_flag.exists()  # noqa: E731
        try:
            FactoryRunner(spec, REPO, factory_run_id=factory_run_id, stop_when=stop_when).run()
        except Exception as exc:  # noqa: BLE001 - a crashed chunk is recorded, never retried in a loop here
            ledger.event("chunk_crashed", error=f"{type(exc).__name__}: {exc}"[:300])
        results = agent_results(REPO / ".agentgraph" / "runs", factory_run_id)
        limited = limit_flag.exists() or any(r["error"] == "UsageLimit" for r in results.values())
        for tid in chunk:
            task = ledger.data["tasks"][tid]
            task.setdefault("factory_runs", []).append(factory_run_id)
            research = results.get(tid, {})
            verify = next((results.get(v["name"], {}) for v in verifiers if tid in v["brief"]), {})
            task["cost"] = round(task.get("cost", 0) + research.get("cost", 0), 4)
            if research.get("error") == "UsageLimit" or verify.get("error") == "UsageLimit" or (limited and tid not in results):
                task["status"] = "pending"  # not this task's fault: no attempt is spent
                task["attempts"] -= 1
                continue
            check = check_task(slug, task)
            complete = check.get("ok") and not check.get("missing_outcomes")
            if complete and verify and not verify.get("error"):
                task["status"], task["verified"] = "verified", True
            elif complete:
                task["status"] = "researched"
            else:
                task["status"] = "failed"
                task["errors"].append({"at": now(), "research": research.get("error"), "verify": verify.get("error"),
                                       "missing": (check.get("missing_outcomes") or [])[:10], "failing_citations": check.get("failing_citations", [])[:10]})
            task["check"] = {"fields": check.get("fields"), "citations": check.get("citations")}
        ledger.event("chunk_finished", tasks=chunk, factory_run_id=factory_run_id, limited=limited)
        if limited:
            ledger.data["stopped"] = {"at": now(), "reason": "usage_limit", "detail": (limit_flag.read_text(encoding="utf-8") if limit_flag.exists() else "")[:300]}
            ledger.save()
            print(f"usage limit reached; checkpointed. Resume after the window resets: drive.py resume --slug {slug}")
            return EXIT_USAGE_LIMIT
        if stop_file.exists():
            ledger.data["stopped"] = {"at": now(), "reason": "stop_requested"}
            ledger.save()
            print("stopped on request; resume with drive.py resume")
            return EXIT_STOPPED


def probe() -> int:
    """Usage headroom check: one tiny haiku call on the subscription login. 0 = ok, 75 = limited, 1 = auth problem."""
    import asyncio

    from agentgraph.dispatcher import LIMIT_NOTICE_PATTERN, USAGE_LIMIT_PATTERN
    from claude_agent_sdk import ClaudeAgentOptions, ResultMessage, query

    for key in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
        os.environ.pop(key, None)

    async def ask() -> dict:
        seen = {"auth": None, "text": "", "error": False}
        async for message in query(prompt="Reply with the single word OK.", options=ClaudeAgentOptions(model="haiku", max_turns=1, allowed_tools=[])):
            if getattr(message, "subtype", None) == "init" and isinstance(getattr(message, "data", None), dict):
                seen["auth"] = message.data.get("apiKeySource")
            if isinstance(message, ResultMessage):
                seen["text"], seen["error"] = str(message.result or message.subtype), bool(message.is_error)
        return seen

    try:
        seen = asyncio.run(ask())
    except Exception as exc:  # noqa: BLE001
        seen = {"auth": None, "text": f"{type(exc).__name__}: {exc}", "error": True}
    limited = bool(LIMIT_NOTICE_PATTERN.match(seen["text"].strip()) or (seen["error"] and USAGE_LIMIT_PATTERN.search(seen["text"])))
    reset = None
    if limited and "|" in seen["text"]:
        tail = seen["text"].rsplit("|", 1)[1].strip()
        if tail.isdigit():
            reset = datetime.fromtimestamp(int(tail), timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    subscription = seen["auth"] in (None, "none")
    print(json.dumps({"subscription_login": subscription, "api_key_source": seen["auth"], "usage_limited": limited, "resets_at": reset,
                      "reply": seen["text"][:120]}))
    if not subscription:
        return 1
    return EXIT_USAGE_LIMIT if limited else 0


def summary(ledger: Ledger) -> dict:
    tasks = ledger.data["tasks"].values()
    counts: dict = {}
    for task in tasks:
        counts[task["status"]] = counts.get(task["status"], 0) + 1
    fields: dict = {}
    for task in tasks:
        for field, tally in ((task.get("check") or {}).get("fields") or {}).items():
            agg = fields.setdefault(field.split(":")[0], {"filled": 0, "no_source_found": 0, "missing": 0})
            for key in agg:
                agg[key] += tally.get(key, 0)
    exhausted = [tid for tid, t in ledger.data["tasks"].items() if t["status"] == "failed" and t["attempts"] >= ledger.data["settings"]["max_attempts"]]
    return {"slug": ledger.data["slug"], "tasks": len(ledger.data["tasks"]), "by_status": counts, "fields": fields,
            "cost_equivalent_usd": round(sum(t.get("cost", 0) for t in tasks), 2), "stopped": ledger.data.get("stopped"),
            "failed_exhausted": exhausted[:20]}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["start", "resume", "status", "stop", "probe", "prioritize"])
    parser.add_argument("--slug", required=True)
    parser.add_argument("--scope", default="all")
    parser.add_argument("--batch", type=int, default=40)
    parser.add_argument("--chunk", type=int, default=8)
    parser.add_argument("--max-attempts", type=int, default=3)
    parser.add_argument("--concurrency", type=int, default=4)
    parser.add_argument("--research-model", default="haiku")
    parser.add_argument("--verify-model", default="sonnet")
    parser.add_argument("--defer", help="comma list of fields left to a later pass (start only)")
    parser.add_argument("--only", help="comma list: research just these fields (start only)")
    parser.add_argument("--spec", default="priority.json", help="prioritize: JSON spec file (relative to runs/<slug>/)")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    if args.command == "start":
        return start(args)
    if args.command == "probe":
        return probe()
    ledger = Ledger(args.slug)
    if ledger.data is None:
        print(f"no run {args.slug}", file=sys.stderr)
        return 2
    if args.command == "status":
        print(json.dumps(summary(ledger), indent=None if args.json else 1))
        return 0
    if args.command == "stop":
        (ledger.dir / "STOP").write_text(now(), encoding="utf-8")
        print("stop requested; the driver exits after the agents in flight finish")
        return 0
    if args.command == "prioritize":
        spec_path = Path(args.spec) if Path(args.spec).is_absolute() else ledger.dir / args.spec
        print(json.dumps(apply_priority(ledger, json.loads(spec_path.read_text(encoding="utf-8")))))
        return 0
    # resume: tasks left "running" by a killed driver are reset (their attempt is not counted twice).
    for task in ledger.data["tasks"].values():
        if task["status"] == "running":
            task["status"] = "pending"
            task["attempts"] = max(0, task["attempts"] - 1)
    return run(ledger)


if __name__ == "__main__":
    sys.exit(main())
