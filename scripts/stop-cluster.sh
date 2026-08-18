#!/usr/bin/env bash
set -euo pipefail
DATA="${COCKROACH_STORE:-/tmp/interlock-crdb}"
if [[ -f "${DATA}.pid" ]]; then
  kill "$(cat "${DATA}.pid")" 2>/dev/null || true
  rm -f "${DATA}.pid"
fi
echo "cluster stopped"
