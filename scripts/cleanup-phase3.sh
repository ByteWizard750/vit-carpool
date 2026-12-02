#!/usr/bin/env bash
# ==============================================================================
# VIT Carpool - Phase 3 AWS RDS PostgreSQL Cleanup & Safe Teardown Script
# Target: AWS Sydney (ap-southeast-2) | Account: 575936991768
# Role: VITCarpoolDeployerRole
# Strict Safeguards: Snapshot Verification Gate & Deletion Protection Defense
# ==============================================================================
set -euo pipefail
export AWS_PAGER=""
set +x

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MANIFEST_FILE="${SCRIPT_DIR}/../.phase3-manifest.json"

TARGET_ACCOUNT="575936991768"
TARGET_REGION="ap-southeast-2"
PROJECT_TAG="vit-carpool"
DEPLOYER_ROLE_ARN="arn:aws:iam::${TARGET_ACCOUNT}:role/VITCarpoolDeployerRole"

DB_IDENTIFIER="vit-carpool-prod-db"

FORCE_CLEANUP="false"
for arg in "$@"; do
  if [[ "${arg}" == "--force-delete-with-snapshot" ]]; then
    FORCE_CLEANUP="true"
  fi
done

echo "=============================================================================="
echo "VIT Carpool — Phase 3 RDS Database Safe Teardown"
echo "Timestamp: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "Region: ${TARGET_REGION} | Account: ${TARGET_ACCOUNT}"
echo "Target DB: ${DB_IDENTIFIER}"
echo "=============================================================================="

# ------------------------------------------------------------------------------
# 1. Identity & Session Setup
# ------------------------------------------------------------------------------
CURRENT_CALLER_JSON=$(aws sts get-caller-identity --output json)
CURRENT_ARN=$(python3 -c "import sys, json; print(json.loads('''${CURRENT_CALLER_JSON}''')['Arn'])")
CURRENT_ACCOUNT=$(python3 -c "import sys, json; print(json.loads('''${CURRENT_CALLER_JSON}''')['Account'])")

if [[ "${CURRENT_ACCOUNT}" != "${TARGET_ACCOUNT}" ]]; then
  echo "[-] ERROR: Connected to unauthorized account ${CURRENT_ACCOUNT}. Expected ${TARGET_ACCOUNT}." >&2
  exit 1
fi

if [[ "${CURRENT_ARN}" != *"assumed-role/VITCarpoolDeployerRole"* ]]; then
  echo "[*] Assuming deployer role..."
  ASSUME_OUTPUT=$(aws sts assume-role \
    --role-arn "${DEPLOYER_ROLE_ARN}" \
    --role-session-name "phase3-cleanup-$(date +%s)" \
    --endpoint-url "https://sts.${TARGET_REGION}.amazonaws.com" \
    --region "${TARGET_REGION}" \
    --output json)

  export AWS_ACCESS_KEY_ID=$(python3 -c "import sys, json; print(json.loads('''${ASSUME_OUTPUT}''')['Credentials']['AccessKeyId'])")
  export AWS_SECRET_ACCESS_KEY=$(python3 -c "import sys, json; print(json.loads('''${ASSUME_OUTPUT}''')['Credentials']['SecretAccessKey'])")
  export AWS_SESSION_TOKEN=$(python3 -c "import sys, json; print(json.loads('''${ASSUME_OUTPUT}''')['Credentials']['SessionToken'])")
  export AWS_DEFAULT_REGION="${TARGET_REGION}"
fi

export AWS_DEFAULT_REGION="${TARGET_REGION}"

# ------------------------------------------------------------------------------
# 2. Safety Guards & Manifest Inspection
# ------------------------------------------------------------------------------
if [[ ! -f "${MANIFEST_FILE}" ]]; then
  echo "[!] Manifest file ${MANIFEST_FILE} not found."
  echo "    Checking directly if RDS instance ${DB_IDENTIFIER} exists in AWS..."
fi

# Check if DB instance exists in AWS
DB_STATUS=$(aws rds describe-db-instances \
  --db-instance-identifier "${DB_IDENTIFIER}" \
  --query "DBInstances[0].DBInstanceStatus" \
  --output text 2>/dev/null || echo "NOT_FOUND")

if [[ "${DB_STATUS}" == "NOT_FOUND" ]]; then
  echo "[+] RDS DB instance ${DB_IDENTIFIER} does not exist in AWS Sydney. Nothing to delete."
else
  echo "[*] Found active DB instance ${DB_IDENTIFIER} with status: '${DB_STATUS}'."

  # Check deletion protection
  DEL_PROT=$(aws rds describe-db-instances \
    --db-instance-identifier "${DB_IDENTIFIER}" \
    --query "DBInstances[0].DeletionProtection" \
    --output text)

  # Check Project tag
  INSTANCE_ARN="arn:aws:rds:${TARGET_REGION}:${TARGET_ACCOUNT}:db:${DB_IDENTIFIER}"
  TAG_PROJECT=$(aws rds list-tags-for-resource \
    --resource-name "${INSTANCE_ARN}" \
    --query "TagList[?Key=='Project'].Value | [0]" \
    --output text 2>/dev/null || echo "")

  if [[ "${TAG_PROJECT}" != "${PROJECT_TAG}" ]]; then
    echo "[-] FATAL SECURITY ERROR: Database ${DB_IDENTIFIER} is not tagged Project=${PROJECT_TAG} (found: '${TAG_PROJECT}')." >&2
    echo "    Refusing to touch or delete untagged database." >&2
    exit 1
  fi

  # Guard against accidental deletion
  if [[ "${FORCE_CLEANUP}" != "true" ]]; then
    echo ""
    echo "=============================================================================="
    echo "[-] SAFETY INTERVENTION: DESTRUCTIVE OPERATION BLOCKED"
    echo "=============================================================================="
    echo "Database '${DB_IDENTIFIER}' is currently ACTIVE in AWS Sydney."
    echo "Deletion Protection is: ${DEL_PROT}"
    echo ""
    echo "To protect active production data, this script will NOT delete an active"
    echo "database without explicit authorization and verified final snapshot creation."
    echo ""
    echo "If you intend to decommission this database, rerun with:"
    echo "    bash scripts/cleanup-phase3.sh --force-delete-with-snapshot"
    echo "=============================================================================="
    exit 1
  fi

  # ----------------------------------------------------------------------------
  # 3. Snapshot Verification Gate
  # ----------------------------------------------------------------------------
  SNAPSHOT_ID="vit-carpool-final-cleanup-$(date +%Y%m%d%H%M%S)"
  echo ""
  echo "------------------------------------------------------------------------------"
  echo "Step 1: Creating Mandatory Pre-Decommission Snapshot: ${SNAPSHOT_ID}..."
  echo "------------------------------------------------------------------------------"

  aws rds create-db-snapshot \
    --db-instance-identifier "${DB_IDENTIFIER}" \
    --db-snapshot-identifier "${SNAPSHOT_ID}" \
    --tags \
      Key=Project,Value=vit-carpool \
      Key=Environment,Value=production \
      Key=Type,Value=cleanup-final-snapshot

  echo "[*] Waiting for snapshot ${SNAPSHOT_ID} to complete..."
  aws rds wait db-snapshot-completed --db-snapshot-identifier "${SNAPSHOT_ID}"
  echo "[+] Verified pre-decommission snapshot ${SNAPSHOT_ID} is 100% completed and stored."

  # ----------------------------------------------------------------------------
  # 4. Disable Deletion Protection & Terminate Instance
  # ----------------------------------------------------------------------------
  if [[ "${DEL_PROT}" == "True" || "${DEL_PROT}" == "true" ]]; then
    echo "[*] Disabling Deletion Protection on ${DB_IDENTIFIER}..."
    aws rds modify-db-instance \
      --db-instance-identifier "${DB_IDENTIFIER}" \
      --no-deletion-protection \
      --apply-immediately

    echo "[*] Waiting for instance modification to stabilize..."
    aws rds wait db-instance-available --db-instance-identifier "${DB_IDENTIFIER}"
    echo "[+] Deletion protection disabled."
  fi

  FINAL_SNAPSHOT_NAME="vit-carpool-term-$(date +%Y%m%d%H%M%S)"
  echo "[*] Deleting RDS DB instance ${DB_IDENTIFIER} with final snapshot ${FINAL_SNAPSHOT_NAME}..."
  aws rds delete-db-instance \
    --db-instance-identifier "${DB_IDENTIFIER}" \
    --final-db-snapshot-identifier "${FINAL_SNAPSHOT_NAME}"

  echo "[*] Waiting for DB instance ${DB_IDENTIFIER} to be fully deleted from AWS..."
  aws rds wait db-instance-deleted --db-instance-identifier "${DB_IDENTIFIER}"
  echo "[+] RDS DB instance ${DB_IDENTIFIER} deleted successfully."
fi

# ------------------------------------------------------------------------------
# 5. Clean Up SSM Parameter Store Credentials (Three-Tier Parameters)
# ------------------------------------------------------------------------------
echo ""
echo "------------------------------------------------------------------------------"
echo "Step 2: Cleaning up SSM Parameter Store database entries..."
echo "------------------------------------------------------------------------------"

SSM_PARAMS=(
  "/vit-carpool/production/DB_MASTER_USER"
  "/vit-carpool/production/DB_MASTER_PASSWORD"
  "/vit-carpool/production/DB_MIGRATOR_USER"
  "/vit-carpool/production/DB_MIGRATOR_PASSWORD"
  "/vit-carpool/production/MIGRATION_DATABASE_URL"
  "/vit-carpool/production/DB_APP_USER"
  "/vit-carpool/production/DB_APP_PASSWORD"
  "/vit-carpool/production/DATABASE_URL"
  "/vit-carpool/production/DB_NAME"
)

for param in "${SSM_PARAMS[@]}"; do
  if aws ssm get-parameter --name "${param}" >/dev/null 2>&1; then
    echo "[*] Deleting SSM parameter: ${param}..."
    aws ssm delete-parameter --name "${param}"
    echo "[+] Deleted ${param}"
  else
    echo "[*] Parameter ${param} not found; skipping."
  fi
done

# ------------------------------------------------------------------------------
# 6. Update Manifest Status
# ------------------------------------------------------------------------------
if [[ -f "${MANIFEST_FILE}" ]]; then
  python3 -c "
import json
data = json.load(open('${MANIFEST_FILE}'))
data['status'] = 'CLEANED_UP'
data['cleaned_up_at'] = '$(date -u +%Y-%m-%dT%H:%M:%SZ)'
json.dump(data, open('${MANIFEST_FILE}', 'w'), indent=2)
"
  echo "[+] Updated manifest status to CLEANED_UP: ${MANIFEST_FILE}"
fi

echo ""
echo "=============================================================================="
echo "Phase 3 Cleanup Complete!"
echo "All Phase 3 database resources and SSM credentials safely decommissioned."
echo "Note: Phase 1 VPC, subnets, route tables, and security groups remain INTACT."
echo "=============================================================================="
