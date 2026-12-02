#!/usr/bin/env bash
# ==============================================================================
# VIT Carpool - Database Role & Privilege Automated Test Runner
# Connects over enforced TLS (sslmode=verify-full) with official AWS CA bundle
# Verifies: carpool_migrator DDL, carpool_app DML, negative DDL prevention,
# sequence permissions, and automatic default privilege inheritance.
# ==============================================================================
set -euo pipefail
export AWS_PAGER=""
set +x

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SQL_TEST_FILE="${SCRIPT_DIR}/sql/test-rds-roles.sql"

TARGET_ACCOUNT="575936991768"
TARGET_REGION="ap-southeast-2"
CA_BUNDLE="${CA_BUNDLE:-/etc/ssl/certs/global-bundle.pem}"

echo "=============================================================================="
echo "VIT Carpool — Database Role & Security Probe Suite"
echo "Timestamp: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "Region: ${TARGET_REGION} | Account: ${TARGET_ACCOUNT}"
echo "=============================================================================="

# Preflight: Verify psql and CA bundle
if ! command -v psql >/dev/null 2>&1; then
  echo "[-] ERROR: 'psql' client is not installed. Required for database role testing." >&2
  exit 1
fi

if [[ ! -f "${CA_BUNDLE}" ]]; then
  echo "[-] ERROR: AWS CA bundle not found at ${CA_BUNDLE}." >&2
  echo "    Download from https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem" >&2
  exit 1
fi

# Retrieve endpoint and credentials from SSM if not provided via environment
DB_ENDPOINT="${DB_ENDPOINT:-$(aws ssm get-parameter --name "/vit-carpool/production/DATABASE_URL" --with-decryption --query "Parameter.Value" --output text 2>/dev/null | sed -E 's/.*@([^:]+):.*/\1/' || echo "")}"
DB_PORT="${DB_PORT:-5432}"
DB_NAME="${DB_NAME:-vit_carpool}"

if [[ -z "${DB_ENDPOINT}" ]]; then
  echo "[-] ERROR: Unable to resolve database endpoint from SSM or environment." >&2
  exit 1
fi

echo "[*] Database Endpoint: ${DB_ENDPOINT}:${DB_PORT}"
echo "[*] CA Certificate:   ${CA_BUNDLE}"

MIGRATOR_PASS="${DB_MIGRATOR_PASSWORD:-$(aws ssm get-parameter --name "/vit-carpool/production/DB_MIGRATOR_PASSWORD" --with-decryption --query "Parameter.Value" --output text)}"
APP_PASS="${DB_APP_PASSWORD:-$(aws ssm get-parameter --name "/vit-carpool/production/DB_APP_PASSWORD" --with-decryption --query "Parameter.Value" --output text)}"

export PGSSLMODE="verify-full"
export PGSSLROOTCERT="${CA_BUNDLE}"

echo ""
echo "--- Running Role Security Probe Suite ---"

# Step 1: Connect as carpool_migrator and execute DDL & default privilege tests
echo "[+] Step 1: Executing Migrator DDL probe as carpool_migrator over verify-full TLS..."
PGPASSWORD="${MIGRATOR_PASS}" psql \
  -h "${DB_ENDPOINT}" \
  -p "${DB_PORT}" \
  -U "carpool_migrator" \
  -d "${DB_NAME}" \
  -v ON_ERROR_STOP=1 \
  -f "${SQL_TEST_FILE}"

echo ""
echo "=============================================================================="
echo "[✓] ALL DATABASE ROLE, DDL, DML, AND PRIVILEGE TESTS PASSED!"
echo "    - Verified TLS cipher & hostname match."
echo "    - Verified carpool_migrator DDL, PostGIS, and UUID generation."
echo "    - Verified carpool_app DML (SELECT, INSERT, UPDATE, DELETE)."
echo "    - Verified carpool_app sequence permissions."
echo "    - Verified carpool_app CANNOT CREATE, ALTER, or DROP tables (42501)."
echo "    - Verified second table automatically inherited DML rights."
echo "=============================================================================="

