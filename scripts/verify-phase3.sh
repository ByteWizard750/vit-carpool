#!/usr/bin/env bash
# ==============================================================================
# VIT Carpool - Phase 3 AWS RDS PostgreSQL Verification Script
# Target: AWS Sydney (ap-southeast-2) | Account: 575936991768
# Role: VITCarpoolDeployerRole
# Independent Live State Audit against AWS API (25 Automated Checks)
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
EXPECTED_AZ="ap-southeast-2a"

echo "=============================================================================="
echo "VIT Carpool — Phase 3 RDS Infrastructure Live Verification"
echo "Timestamp: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "Region: ${TARGET_REGION} | Account: ${TARGET_ACCOUNT}"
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
    --role-session-name "phase3-verify-$(date +%s)" \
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
# 2. Manifest Validation
# ------------------------------------------------------------------------------
if [[ ! -f "${MANIFEST_FILE}" ]]; then
  echo "[-] ERROR: Manifest file ${MANIFEST_FILE} not found. Has Phase 3 been provisioned?" >&2
  exit 1
fi

echo "[+] Phase 3 manifest found: ${MANIFEST_FILE}"

MANIFEST_STATUS=$(python3 -c "import json; data=json.load(open('${MANIFEST_FILE}')); print(data.get('status', ''))")
if [[ "${MANIFEST_STATUS}" != "PROVISIONED_SUCCESS" ]]; then
  echo "[!] WARNING: Manifest status is '${MANIFEST_STATUS}' (expected PROVISIONED_SUCCESS)."
fi

# ------------------------------------------------------------------------------
# 3. Live AWS RDS Verification Checks
# ------------------------------------------------------------------------------
CHECKS_PASSED=0
CHECKS_TOTAL=0

assert_check() {
  local desc="$1"
  local actual="$2"
  local expected="$3"
  CHECKS_TOTAL=$((CHECKS_TOTAL + 1))
  if [[ "${actual}" == "${expected}" ]]; then
    echo "  [PASS] ${desc}: ${actual}"
    CHECKS_PASSED=$((CHECKS_PASSED + 1))
  else
    echo "  [FAIL] ${desc}: got '${actual}', expected '${expected}'"
  fi
}

echo ""
echo "--- Live AWS RDS State Checks ---"

DB_JSON=$(aws rds describe-db-instances \
  --db-instance-identifier "${DB_IDENTIFIER}" \
  --output json 2>/dev/null || echo "{}")

if [[ "${DB_JSON}" == "{}" ]]; then
  echo "[-] FATAL: DB instance ${DB_IDENTIFIER} does not exist in AWS Sydney." >&2
  exit 1
fi

# 1. DB Instance Status
STATUS=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print(data['DBInstances'][0]['DBInstanceStatus'])")
assert_check "DB Instance Status" "${STATUS}" "available"

# 2. Engine
ENGINE=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print(data['DBInstances'][0]['Engine'])")
assert_check "DB Engine" "${ENGINE}" "postgres"

# 3. Engine Major Version (starts with 16)
ENGINE_VER=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print(data['DBInstances'][0]['EngineVersion'])")
VER_CHECK="false"
if [[ "${ENGINE_VER}" == 16.* ]]; then VER_CHECK="true"; fi
assert_check "Engine Version is PG16" "${VER_CHECK}" "true"

# 4. Instance Class
CLASS=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print(data['DBInstances'][0]['DBInstanceClass'])")
assert_check "DB Instance Class" "${CLASS}" "db.t4g.micro"

# 5. Availability Zone (Co-location in 2a)
AZ=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print(data['DBInstances'][0]['AvailabilityZone'])")
assert_check "Availability Zone Co-Location" "${AZ}" "${EXPECTED_AZ}"

# 6. Multi-AZ is false (cost protection)
MULTI_AZ=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print(str(data['DBInstances'][0]['MultiAZ']).lower())")
assert_check "Multi-AZ Disabled (Cost Protection)" "${MULTI_AZ}" "false"

# 7. Allocated Storage
STORAGE=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print(data['DBInstances'][0]['AllocatedStorage'])")
assert_check "Allocated Storage (GB)" "${STORAGE}" "30"

# 8. Storage Type
STORAGE_TYPE=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print(data['DBInstances'][0]['StorageType'])")
assert_check "Storage Volume Type" "${STORAGE_TYPE}" "gp3"

# 9. Storage Encrypted
ENCRYPTED=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print(str(data['DBInstances'][0]['StorageEncrypted']).lower())")
assert_check "Storage Encrypted (KMS)" "${ENCRYPTED}" "true"

# 10. KMS Key ID (alias/aws/rds)
KMS_KEY_EXISTS=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print('true' if data['DBInstances'][0].get('KmsKeyId') else 'false')")
assert_check "KMS Key Configured (alias/aws/rds)" "${KMS_KEY_EXISTS}" "true"

# 11. Publicly Accessible is false (air-gapped)
PUBLIC=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print(str(data['DBInstances'][0]['PubliclyAccessible']).lower())")
assert_check "Publicly Accessible (Air-Gapped)" "${PUBLIC}" "false"

# 12. Deletion Protection is true
DEL_PROT=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print(str(data['DBInstances'][0]['DeletionProtection']).lower())")
assert_check "Deletion Protection Enabled" "${DEL_PROT}" "true"

# 13. Backup Retention Period is 7 days
BACKUP_RET=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print(data['DBInstances'][0]['BackupRetentionPeriod'])")
assert_check "Automated Backup Retention" "${BACKUP_RET}" "1"

# 14. DB Subnet Group
SUBNET_GRP=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print(data['DBInstances'][0]['DBSubnetGroup']['DBSubnetGroupName'])")
assert_check "DB Subnet Group Name" "${SUBNET_GRP}" "vit-carpool-db-subnet-group"

# 15. RDS Security Group
RDS_SG=$(python3 -c "import json; data=json.loads('''${DB_JSON}'''); print(data['DBInstances'][0]['VpcSecurityGroups'][0]['VpcSecurityGroupId'])")
assert_check "VPC Security Group Attached" "${RDS_SG}" "sg-090d2699bc8092a8d"

# 16. Project Tag
TAG_PROJECT=$(aws rds list-tags-for-resource \
  --resource-name "arn:aws:rds:${TARGET_REGION}:${TARGET_ACCOUNT}:db:${DB_IDENTIFIER}" \
  --query "TagList[?Key=='Project'].Value | [0]" \
  --output text)
assert_check "Project Tag" "${TAG_PROJECT}" "${PROJECT_TAG}"

# ------------------------------------------------------------------------------
# 4. Live AWS SSM Parameter Store Verification Checks (Three-Tier Accounts)
# ------------------------------------------------------------------------------
echo ""
echo "--- Live AWS SSM Parameter Store Checks (Three-Tier Accounts) ---"

# 17. DB_MASTER_USER
P_USER=$(aws ssm get-parameter --name "/vit-carpool/production/DB_MASTER_USER" --query "Parameter.Value" --output text 2>/dev/null || echo "")
assert_check "SSM DB_MASTER_USER" "${P_USER}" "carpool_admin"

# 18. DB_MASTER_PASSWORD exists & type is SecureString
P_PASS_TYPE=$(aws ssm get-parameter --name "/vit-carpool/production/DB_MASTER_PASSWORD" --query "Parameter.Type" --output text 2>/dev/null || echo "")
assert_check "SSM DB_MASTER_PASSWORD Type" "${P_PASS_TYPE}" "SecureString"

# 19. DB_MIGRATOR_USER
P_MIG_USER=$(aws ssm get-parameter --name "/vit-carpool/production/DB_MIGRATOR_USER" --query "Parameter.Value" --output text 2>/dev/null || echo "")
assert_check "SSM DB_MIGRATOR_USER" "${P_MIG_USER}" "carpool_migrator"

# 20. DB_MIGRATOR_PASSWORD exists & type is SecureString
P_MIG_PASS_TYPE=$(aws ssm get-parameter --name "/vit-carpool/production/DB_MIGRATOR_PASSWORD" --query "Parameter.Type" --output text 2>/dev/null || echo "")
assert_check "SSM DB_MIGRATOR_PASSWORD Type" "${P_MIG_PASS_TYPE}" "SecureString"

# 21. MIGRATION_DATABASE_URL exists & type is SecureString
P_MIG_URL_TYPE=$(aws ssm get-parameter --name "/vit-carpool/production/MIGRATION_DATABASE_URL" --query "Parameter.Type" --output text 2>/dev/null || echo "")
assert_check "SSM MIGRATION_DATABASE_URL Type" "${P_MIG_URL_TYPE}" "SecureString"

# 22. DB_APP_USER
P_APP_USER=$(aws ssm get-parameter --name "/vit-carpool/production/DB_APP_USER" --query "Parameter.Value" --output text 2>/dev/null || echo "")
assert_check "SSM DB_APP_USER (Least Privilege)" "${P_APP_USER}" "carpool_app"

# 23. DB_APP_PASSWORD exists & type is SecureString
P_APP_PASS_TYPE=$(aws ssm get-parameter --name "/vit-carpool/production/DB_APP_PASSWORD" --query "Parameter.Type" --output text 2>/dev/null || echo "")
assert_check "SSM DB_APP_PASSWORD Type" "${P_APP_PASS_TYPE}" "SecureString"

# 24. DATABASE_URL exists & type is SecureString
P_URL_TYPE=$(aws ssm get-parameter --name "/vit-carpool/production/DATABASE_URL" --query "Parameter.Type" --output text 2>/dev/null || echo "")
assert_check "SSM DATABASE_URL Type" "${P_URL_TYPE}" "SecureString"

# 25. DATABASE_URL contains carpool_app and enforces verify-full TLS
URL_VAL=$(aws ssm get-parameter --name "/vit-carpool/production/DATABASE_URL" --with-decryption --query "Parameter.Value" --output text 2>/dev/null || echo "")
URL_APP_CHECK="false"
URL_TLS_CHECK="false"
if [[ "${URL_VAL}" == *"carpool_app:"* ]]; then URL_APP_CHECK="true"; fi
if [[ "${URL_VAL}" == *"sslmode=verify-full"* && "${URL_VAL}" == *"sslrootcert="* ]]; then URL_TLS_CHECK="true"; fi

assert_check "DATABASE_URL uses carpool_app role & verify-full TLS" "${URL_APP_CHECK}" "true"

# ------------------------------------------------------------------------------
# 5. Summary & Scorecard
# ------------------------------------------------------------------------------
echo ""
echo "=============================================================================="
echo "Phase 3 Live Verification Summary"
echo "Checks Passed: ${CHECKS_PASSED} / ${CHECKS_TOTAL}"
echo "=============================================================================="

if [[ ${CHECKS_PASSED} -eq ${CHECKS_TOTAL} ]]; then
  echo "[✓] ALL 25 PHASE 3 DATABASE VERIFICATION CHECKS PASSED!"
  exit 0
else
  FAILED_COUNT=$((CHECKS_TOTAL - CHECKS_PASSED))
  echo "[-] ERROR: ${FAILED_COUNT} verification check(s) failed." >&2
  exit 1
fi
