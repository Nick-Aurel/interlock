#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CR="${ROOT}/.tools/cockroach"
HOST="${CRDB_HOST:-localhost:26257}"
if [[ -x "${CR}" ]]; then
  "${CR}" sql --insecure --host="${HOST}" --file "${ROOT}/db/002_rbac.sql"
else
  echo "Using psql against ${MIGRATE_DATABASE_URL:-local}"
  psql "${MIGRATE_DATABASE_URL:-postgresql://root@localhost:26257/interlock?sslmode=disable}" -f "${ROOT}/db/002_rbac.sql"
fi
echo "RBAC provisioned. Verify with: npm run test:rbac"
