"""Build a Conduction factory for a context gap-fill run (see README.md beside this file).

Waves: research (haiku workers, one per task) -> verify (sonnet, runs `gf.sh review`) -> audit (gate re-runs
check-run and the context-layer audit). Writes runs/<slug>/packets/*.jsonl and runs/<slug>/factory.json.

  python -X utf8 reviews/ai/context-gaps/make_mission.py --slug pilot-01 --pilot
  python -X utf8 reviews/ai/context-gaps/make_mission.py --slug full-01 --all [--batch 40] [--verify-share 0.2]
"""
import argparse
import json
import math
from pathlib import Path

# Workers get no raw shell: Conduction's PreToolUse hook denies any Bash command outside this prefix (and all chaining).
BASH_ALLOW = ["bash reviews/ai/context-gaps/gf.sh "]
REPO = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
PACKETS = REPO / "datasets" / "hadith-data" / "context-gaps" / "packets"
NODE = r"C:\Program Files\nodejs\node.exe"
TSX = str(REPO / "node_modules" / "tsx" / "dist" / "cli.mjs")
PILOT_NARRATORS = [
    "pkt:work:jabir-ibn-zayd-al-azdi", "pkt:rawi:19", "pkt:rawi:41", "pkt:rawi:10511", "pkt:rawi:10567", "pkt:rawi:38",
    "pkt:rawi:11002", "pkt:rawi:11004", "pkt:rawi:399", "pkt:rawi:18", "pkt:rawi:400",
]
PILOT_TOPIC = "place:location:77bc3893c0fbc9c2d2a95ce2:c1"  # Basra, 1st c. AH


def load(name):
    with open(PACKETS / name, encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]


def worker_brief(slug, agent, packet_file, kind):
    what = "one shared place x century topic" if kind == "topic" else "a batch of narrator packets"
    return (
        f"You are a gap-fill research worker. Your instructions are {HERE / 'BRIEF-worker.md'} and the source index "
        f"{HERE / 'SOURCES.md'}: read both fully before starting.\n"
        f"Your input is {what}, JSON lines: {packet_file}\n"
        f"Use --run {slug} --agent {agent} on every gf.sh command. Work in {REPO}.\n"
        "Record facts only from quotes you found in the files; when nothing is found record no_source_found with the sources searched. "
        "Do not edit any file in the repository; the CLI is your only write path."
    )


def verifier_brief(slug, agent, workers, share):
    scope = "every row" if share >= 1 else f"a random {int(share * 100)}% of rows (at least 5) plus every event, snapshot and location"
    return (
        f"You are the gap-fill verifier. Your instructions are {HERE / 'BRIEF-verifier.md'}: read it fully first.\n"
        f"Run id: {slug}. Check {scope} written by these workers: {','.join(workers)} "
        f"(list them with `bash reviews/ai/context-gaps/gf.sh run-writes --run {slug} --agents {','.join(workers)}`). Use --run {slug} --agent {agent} on every gf.sh command. "
        f"Work in {REPO}. Do not edit any file."
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--slug", required=True)
    parser.add_argument("--pilot", action="store_true")
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--batch", type=int, default=40)
    parser.add_argument("--verify-share", type=float, default=0.2)
    parser.add_argument("--workers-per-verifier", type=int, default=10)
    parser.add_argument("--concurrency", type=int, default=6)
    args = parser.parse_args()

    narrators = {row["packet_id"]: row for row in load("narrators.jsonl")}
    topics = {row["key"]: row for row in load("topics.jsonl")}
    run_dir = HERE / "runs" / args.slug
    packet_dir = run_dir / "packets"
    packet_dir.mkdir(parents=True, exist_ok=True)

    tasks = []  # (agent, kind, rows)
    if args.pilot:
        chosen = [narrators[pid] for pid in PILOT_NARRATORS]
        tasks += [("nar-01", "narrators", chosen[:6]), ("nar-02", "narrators", chosen[6:])]
        tasks.append(("topic-01", "topic", [{k: v for k, v in topics[PILOT_TOPIC].items() if k != "packets"}]))
        verify_share = 1.0
    elif args.all:
        ordered = list(narrators.values())  # already public-first by mentions
        for index in range(0, len(ordered), args.batch):
            tasks.append((f"nar-{index // args.batch + 1:04d}", "narrators", ordered[index:index + args.batch]))
        for index, topic in enumerate(topics.values()):
            tasks.append((f"topic-{index + 1:04d}", "topic", [{k: v for k, v in topic.items() if k != "packets"}]))
        verify_share = args.verify_share
    else:
        parser.error("--pilot or --all")

    db = ["--database", "production", "--confirm-production"]
    agents = []
    for agent, kind, rows in tasks:
        path = packet_dir / f"{agent}.jsonl"
        path.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8")
        agents.append({"name": agent, "brief": worker_brief(args.slug, agent, path, kind), "tools": ["Bash", "Read", "Grep", "Glob"], "bash_allow": BASH_ALLOW, "sdk": "claude", "model": "haiku"})

    worker_names = [a["name"] for a in agents]
    verifiers = []
    for index in range(math.ceil(len(worker_names) / args.workers_per_verifier)):
        group = worker_names[index * args.workers_per_verifier:(index + 1) * args.workers_per_verifier]
        name = f"verify-{index + 1:03d}"
        verifiers.append({"name": name, "brief": verifier_brief(args.slug, name, group, verify_share), "tools": ["Bash", "Read", "Grep", "Glob"], "bash_allow": BASH_ALLOW, "sdk": "claude", "model": "sonnet"})

    factory = {
        "slug": f"context-gaps-{args.slug}",
        "description": f"context gap-fill {args.slug}: {len(agents)} haiku workers, {len(verifiers)} sonnet verifiers",
        "waves": [
            {"slug": "research", "agents": agents, "max_turns": 120, "max_concurrency": args.concurrency, "synthesis": None},
            {"slug": "verify", "agents": verifiers, "max_turns": 150, "max_concurrency": args.concurrency, "synthesis": None,
             # Code decides "done": every packet field has an outcome and every run citation re-verifies.
             "gate": {"command": {"argv": [NODE, TSX, str(REPO / "src/scripts/db/context-gaps/check-run.ts"), "--run", args.slug,
                                           "--packets", str(packet_dir), "--out", str(run_dir / "check-run.json"), *db], "timeout": 900}}},
            {
                "slug": "audit",
                "agents": [{"name": "audit-summary", "sdk": "claude", "model": "haiku", "tools": ["Read"],
                            "brief": f"Read {run_dir / 'check-run.json'} if it exists and answer in five lines: packets, fields filled vs no_source_found, missing outcomes, failing citations. Do nothing else."}],
                "max_turns": 6,
                # Final audit re-run (whole archive, public gate); its report lands in runs/<slug>/audit.md via the README command.
                "gate": {"command": {"argv": [NODE, TSX, "--conditions=react-server", str(REPO / "src/scripts/db/audit-context-layers.ts"), *db], "timeout": 1200}},
                "synthesis": None,
            },
        ],
    }
    (run_dir / "factory.json").write_text(json.dumps(factory, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"{run_dir / 'factory.json'}: {len(agents)} workers, {len(verifiers)} verifiers")


if __name__ == "__main__":
    main()
