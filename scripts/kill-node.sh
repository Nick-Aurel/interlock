#!/usr/bin/env bash
# Demo shot 1: terminate one node while a grant is in flight.
# Usage: ./scripts/kill-node.sh [1|2|3]
set -euo pipefail
DATA="${COCKROACH_STORE:-/tmp/cockroach-interlock}"
NODE="${1:-3}"
PID_FILE="${DATA}/n${NODE}.pid"
if [[ ! -f "${PID_FILE}" ]]; then
  echo "no pid file for node ${NODE}" >&2
  exit 1
fi
PID="$(cat "${PID_FILE}")"
echo "killing node ${NODE} pid ${PID} at $(date -u +%Y-%m-%dT%H:%M:%SZ)"
kill "${PID}"
rm -f "${PID_FILE}"
echo "node ${NODE} down. remaining SQL still served on surviving leaseholders."
