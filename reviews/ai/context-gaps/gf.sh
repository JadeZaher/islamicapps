#!/usr/bin/env bash
# Gap-fill CLI for mission workers (least-privilege gapfill_writer role, no delete/DDL): bash reviews/ai/context-gaps/gf.sh <command> [flags]
# `run-writes` lists a run's rows for the verifier lane (read-only script, same role).
cd "$(dirname "$0")/../../.." || exit 1
# Workers may not pick the database: argument() is first-wins, so a caller-supplied --database would override ours.
for arg in "$@"; do
  case "$arg" in --database*|--confirm-production*) echo "gf.sh: --database/--confirm-production are fixed by gf.sh" >&2; exit 2;; esac
done
if [ "$1" = "run-writes" ]; then
  shift
  exec node node_modules/tsx/dist/cli.mjs src/scripts/db/context-gaps/run-writes.ts "$@" --database gapfill
fi
exec node node_modules/tsx/dist/cli.mjs src/scripts/db/context-gaps/gapfill-cli.ts "$@" --database gapfill
