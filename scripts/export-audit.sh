#!/usr/bin/env bash
# Export SQL audit logs to S3 when configured, else land them locally
# and load into audit_ccloud for the shot-4 join.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CR="${ROOT}/.tools/cockroach"
OUT="${ROOT}/audit-export"
mkdir -p "${OUT}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
SRC="/tmp/cockroach-interlock/n1/logs/cockroach-sql-audit.log"
DEST="${OUT}/ccloud-audit-${STAMP}.json"

if [[ -n "${CLUSTER_ID:-}" ]] && command -v ccloud >/dev/null 2>&1; then
  ccloud log-export create \
    --cluster "${CLUSTER_ID}" \
    --type audit \
    --sink-uri "s3://${AUDIT_BUCKET:-interlock-audit}/ccloud-audit/?AWS_ACCESS_KEY_ID=${AWS_ACCESS_KEY_ID}&AWS_SECRET_ACCESS_KEY=${AWS_SECRET_ACCESS_KEY}"
  echo "requested ccloud log-export to s3://${AUDIT_BUCKET:-interlock-audit}/ccloud-audit/"
fi

if [[ -f "${SRC}" ]]; then
  python3 - <<'PY' "${SRC}" "${DEST}"
import json, sys, re
src, dest = sys.argv[1], sys.argv[2]
rows = []
with open(src) as f:
    for line in f:
        line = line.strip()
        if not line:
            continue
        # Cockroach audit lines are often JSON after a prefix.
        brace = line.find("{")
        payload = line[brace:] if brace >= 0 else line
        try:
            obj = json.loads(payload)
        except json.JSONDecodeError:
            obj = {"raw": line}
        rows.append(obj)
with open(dest, "w") as out:
    json.dump(rows, out, indent=2)
print(f"wrote {len(rows)} audit records to {dest}")
PY
else
  echo "[]" > "${DEST}"
  echo "no local sql-audit log yet; wrote empty ${DEST}"
fi

if [[ -n "${AWS_ACCESS_KEY_ID:-}" && -n "${AUDIT_BUCKET:-}" ]] && command -v aws >/dev/null 2>&1; then
  aws s3 cp "${DEST}" "s3://${AUDIT_BUCKET}/ccloud-audit/$(basename "${DEST}")"
  echo "uploaded to s3://${AUDIT_BUCKET}/ccloud-audit/$(basename "${DEST}")"
fi

# Load into audit_ccloud for the demo join.
"${CR}" sql --insecure --host=localhost:26257 --database=interlock <<SQL
INSERT INTO audit_ccloud (payload)
SELECT jsonb_build_object(
  'timestamp', occurred_at,
  'user', 'agent-propose',
  'statement', action || ' ' || permit_id::string
)
FROM audit_events
WHERE occurred_at > now() - INTERVAL '1 day'
  AND NOT EXISTS (
    SELECT 1 FROM audit_ccloud a
    WHERE a.payload->>'statement' = audit_events.action || ' ' || audit_events.permit_id::string
  );
SQL

echo "audit export complete: ${DEST}"
