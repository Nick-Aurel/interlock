#!/usr/bin/env bash
# Wrapper kept for the README path. Real work is scripts/export-audit.ts:
# parse cockroach-sql-audit logs, upload to S3, load audit_ccloud for shot 4.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "${ROOT}"
exec npx tsx scripts/export-audit.ts
