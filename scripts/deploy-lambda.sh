#!/usr/bin/env bash
# Bundle the mediation handler. Deploys with SAM when AWS is configured.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "${ROOT}"

npx esbuild src/lambda/handler.ts \
  --bundle \
  --platform=node \
  --target=node20 \
  --outfile=lambda-dist/index.js \
  --external:pg-native

(cd lambda-dist && zip -q function.zip index.js)
echo "bundle: lambda-dist/function.zip ($(wc -c < lambda-dist/function.zip) bytes)"

if ! command -v aws >/dev/null 2>&1 || [[ -z "${AWS_ACCESS_KEY_ID:-}" ]]; then
  echo "AWS CLI/credentials not set. Upload later with:"
  echo "  aws lambda update-function-code --function-name interlock-grant --zip-file fileb://lambda-dist/function.zip"
  exit 0
fi

if command -v sam >/dev/null 2>&1; then
  sam deploy \
    --template-file infra/sam.yaml \
    --stack-name "${SAM_STACK:-interlock-grant}" \
    --resolve-s3 \
    --capabilities CAPABILITY_IAM \
    --no-confirm-changeset \
    --no-fail-on-empty-changeset \
    --parameter-overrides \
      "DatabaseUrl=${DATABASE_URL}" \
      "ExecuteDatabaseUrl=${EXECUTE_DATABASE_URL}" \
      "McpDatabaseUrl=${MCP_DATABASE_URL}" \
      "AuditBucket=${AUDIT_BUCKET:-interlock-audit}"
else
  aws lambda update-function-code \
    --function-name "${LAMBDA_NAME:-interlock-grant}" \
    --zip-file "fileb://${ROOT}/lambda-dist/function.zip"
  echo "updated ${LAMBDA_NAME:-interlock-grant}"
fi
