#!/usr/bin/env bash
# Local 3-node insecure cluster. Shot 1 kills one node mid-grant;
# surviving leaseholders must still commit.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CR="${ROOT}/.tools/cockroach"
DATA="${COCKROACH_STORE:-/tmp/cockroach-interlock}"
mkdir -p "${DATA}/n1" "${DATA}/n2" "${DATA}/n3"

# A leftover single-node on 26257 would block the 3-node join.
if [[ -f /tmp/interlock-crdb.pid ]]; then
  kill "$(cat /tmp/interlock-crdb.pid)" 2>/dev/null || true
  rm -f /tmp/interlock-crdb.pid
fi

start_node() {
  local n="$1" port="$2" http="$3"
  if [[ -f "${DATA}/n${n}.pid" ]] && kill -0 "$(cat "${DATA}/n${n}.pid")" 2>/dev/null; then
    echo "node ${n} already running"
    return
  fi
  "${CR}" start --insecure \
    --store="path=${DATA}/n${n},ballast-size=1MiB" \
    --listen-addr="localhost:${port}" \
    --advertise-addr="localhost:${port}" \
    --http-addr="localhost:${http}" \
    --join=localhost:26257,localhost:26258,localhost:26259 \
    --pid-file="${DATA}/n${n}.pid" \
    --background
}

start_node 1 26257 8080
start_node 2 26258 8081
start_node 3 26259 8082

ready=
for i in $(seq 1 20); do
  if "${CR}" sql --insecure --host=localhost:26257 -e "SELECT 1" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done

if [[ -z "${ready}" ]]; then
  "${CR}" init --insecure --host=localhost:26257 || true
  sleep 2
fi

"${CR}" sql --insecure --host=localhost:26257 -e "SELECT 1 AS cluster_up;"
echo "sql: postgresql://root@localhost:26257/interlock?sslmode=disable"
echo "nodes: 26257 / 26258 / 26259   kill one with: npm run kill-node"
