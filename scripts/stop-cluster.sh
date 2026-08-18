#!/usr/bin/env bash
set -euo pipefail
DATA="${COCKROACH_STORE:-/tmp/cockroach-interlock}"
for n in 1 2 3; do
  if [[ -f "${DATA}/n${n}.pid" ]]; then
    kill "$(cat "${DATA}/n${n}.pid")" 2>/dev/null || true
    rm -f "${DATA}/n${n}.pid"
    echo "stopped node ${n}"
  fi
done
if [[ -f /tmp/interlock-crdb.pid ]]; then
  kill "$(cat /tmp/interlock-crdb.pid)" 2>/dev/null || true
  rm -f /tmp/interlock-crdb.pid
fi
echo "cluster stopped"
