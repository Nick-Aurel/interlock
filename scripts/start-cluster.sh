#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CR="${ROOT}/.tools/cockroach"
DATA="${COCKROACH_STORE:-/tmp/interlock-crdb}"
mkdir -p "${DATA}"

if [[ -f "${DATA}.pid" ]] && kill -0 "$(cat "${DATA}.pid")" 2>/dev/null; then
  echo "cluster already running"
else
  "${CR}" start-single-node --insecure \
    --store="path=${DATA},ballast-size=1MiB" \
    --listen-addr=localhost:26257 \
    --advertise-addr=localhost:26257 \
    --http-addr=localhost:8080 \
    --pid-file="${DATA}.pid" \
    --background
fi

for i in 1 2 3 4 5 6 7 8 9 10; do
  if "${CR}" sql --insecure --host=localhost:26257 -e "SELECT 1" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
"${CR}" sql --insecure --host=localhost:26257 -e "SELECT 1 AS cluster_up;"
echo "sql: postgresql://root@localhost:26257/interlock?sslmode=disable"
