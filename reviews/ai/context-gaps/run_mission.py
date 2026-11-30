"""Run a context gap-fill factory in-process with Conduction's FactoryRunner, then print per-agent cost.

  python -X utf8 reviews/ai/context-gaps/run_mission.py reviews/ai/context-gaps/runs/<slug>/factory.json
State: <repo>/.agentgraph/factory-runs/<id>/state.json; transcripts under <repo>/.agentgraph/runs/.
"""
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, r"C:\Users\atooz\Programming\conduction")
from agentgraph.factory import FactoryRunner, load_factory_spec  # noqa: E402
from agentgraph.manifest import ensure_agentgraph_gitignore  # noqa: E402

REPO = Path(__file__).resolve().parents[3]


def costs(run_root: Path, prefix: str) -> dict:
    """Sum agent.responded cost per agent across the factory's wave logs (events are wrapped under "event")."""
    totals = {}
    for log in run_root.glob(f"{prefix}*/run*.jsonl"):
        for line in log.read_text(encoding="utf-8").splitlines():
            event = json.loads(line).get("event", {})
            if event.get("type") == "agent.responded":
                payload = event.get("payload") or {}
                name = payload.get("worker") or "?"
                totals[name] = totals.get(name, 0.0) + float(payload.get("cost_usd") or 0)
    return totals


def main():
    spec = load_factory_spec(sys.argv[1])
    ensure_agentgraph_gitignore(str(REPO))
    run_id = f"{spec.slug}-{int(time.time())}"
    state = FactoryRunner(spec, REPO, factory_run_id=run_id).run()
    print(json.dumps({"factory_run_id": run_id, "status": getattr(state, "status", None)}, default=str))
    print(json.dumps(costs(REPO / ".agentgraph" / "runs", run_id), indent=1))


if __name__ == "__main__":
    main()
