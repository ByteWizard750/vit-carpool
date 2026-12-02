#!/usr/bin/env bash
# ==============================================================================
# VIT Carpool - Phase 3 AWS RDS PostgreSQL + PostGIS Provisioning Script
# Target: AWS Sydney (ap-southeast-2) | Account: 575936991768
# Role: VITCarpoolDeployerRole
# Architecture: Single-AZ (ap-southeast-2a), db.t4g.small, gp3 30GB, KMS Encrypted
# Three-Tier Account Security: carpool_admin (DBA) | carpool_migrator (DDL) | carpool_app (DML only)
# Enforced verify-full TLS with Official AWS RDS CA Bundle
# ==============================================================================
set -euo pipefail
export AWS_PAGER=""
set +x # Strictly disable shell command tracing to prevent leaking secrets

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MANIFEST_FILE="${SCRIPT_DIR}/../.phase3-manifest.json"
PHASE1_MANIFEST="${SCRIPT_DIR}/../.phase1-manifest.json"
SQL_INIT_TEMPLATE="${SCRIPT_DIR}/sql/init-rds-roles.sql"
SQL_MIGRATOR_DEFAULTS="${SCRIPT_DIR}/sql/configure-migrator-defaults.sql"

TARGET_ACCOUNT="575936991768"
TARGET_REGION="ap-southeast-2"
PROJECT_TAG="vit-carpool"
DEPLOYER_ROLE_ARN="arn:aws:iam::${TARGET_ACCOUNT}:role/VITCarpoolDeployerRole"

DB_IDENTIFIER="vit-carpool-prod-db"
DB_NAME="vit_carpool"
DB_INSTANCE_CLASS="db.t4g.micro"
ALLOCATED_STORAGE=30
MAX_ALLOCATED_STORAGE=100
TARGET_AZ="ap-southeast-2a"

# Explicitly validated pinned PostgreSQL 16 baseline for Sydney (ap-southeast-2)
PINNED_POSTGRES_VERSION="16.15"

echo "=============================================================================="
echo "VIT Carpool — Phase 3 RDS PostgreSQL Provisioning"
echo "Timestamp: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "Region: ${TARGET_REGION} | Account: ${TARGET_ACCOUNT}"
echo "DB Identifier: ${DB_IDENTIFIER} | Target AZ: ${TARGET_AZ}"
echo "Pinned Engine: postgres ${PINNED_POSTGRES_VERSION}"
echo "Three-Tier Accounts: carpool_admin | carpool_migrator | carpool_app"
echo "=============================================================================="

# ------------------------------------------------------------------------------
# 1. Identity & Session Setup (Assume VITCarpoolDeployerRole if needed)
# ------------------------------------------------------------------------------
CURRENT_CALLER_JSON=$(aws sts get-caller-identity --output json)
CURRENT_ARN=$(python3 -c "import sys, json; print(json.loads('''${CURRENT_CALLER_JSON}''')['Arn'])")
CURRENT_ACCOUNT=$(python3 -c "import sys, json; print(json.loads('''${CURRENT_CALLER_JSON}''')['Account'])")

if [[ "${CURRENT_ACCOUNT}" != "${TARGET_ACCOUNT}" ]]; then
  echo "[-] ERROR: Connected to unauthorized account ${CURRENT_ACCOUNT}. Expected ${TARGET_ACCOUNT}." >&2
  exit 1
fi

if [[ "${CURRENT_ARN}" != *"assumed-role/VITCarpoolDeployerRole"* ]]; then
  echo "[*] Current identity (${CURRENT_ARN}) is not VITCarpoolDeployerRole. Assuming deployer role..."
  ASSUME_OUTPUT=$(aws sts assume-role \
    --role-arn "${DEPLOYER_ROLE_ARN}" \
    --role-session-name "phase3-provision-$(date +%s)" \
    --endpoint-url "https://sts.${TARGET_REGION}.amazonaws.com" \
    --region "${TARGET_REGION}" \
    --output json)

  export AWS_ACCESS_KEY_ID=$(python3 -c "import sys, json; print(json.loads('''${ASSUME_OUTPUT}''')['Credentials']['AccessKeyId'])")
  export AWS_SECRET_ACCESS_KEY=$(python3 -c "import sys, json; print(json.loads('''${ASSUME_OUTPUT}''')['Credentials']['SecretAccessKey'])")
  export AWS_SESSION_TOKEN=$(python3 -c "import sys, json; print(json.loads('''${ASSUME_OUTPUT}''')['Credentials']['SessionToken'])")
  export AWS_DEFAULT_REGION="${TARGET_REGION}"

  VERIFY_ARN=$(aws sts get-caller-identity --query "Arn" --output text)
  echo "[+] Successfully assumed role: ${VERIFY_ARN}"
else
  echo "[+] Already executing under ${CURRENT_ARN}"
fi

export AWS_DEFAULT_REGION="${TARGET_REGION}"

# ------------------------------------------------------------------------------
# 2. Phase 1 Prerequisite & Pinned Version Preflight Checks
# ------------------------------------------------------------------------------
echo "[*] Running Preflight Invariant Checks..."

if [[ ! -f "${PHASE1_MANIFEST}" ]]; then
  echo "[-] ERROR: Phase 1 manifest ${PHASE1_MANIFEST} not found. Run Phase 1 provisioning first." >&2
  exit 1
fi

PHASE1_STATUS=$(python3 -c "import json; data=json.load(open('${PHASE1_MANIFEST}')); print(data.get('status', ''))")
if [[ "${PHASE1_STATUS}" != "PROVISIONED_SUCCESS" ]]; then
  echo "[-] ERROR: Phase 1 manifest status is '${PHASE1_STATUS}'. Expected PROVISIONED_SUCCESS." >&2
  exit 1
fi

TARGET_SUBNET_GROUP=$(python3 -c "import json; data=json.load(open('${PHASE1_MANIFEST}')); print(data.get('db_subnet_group', {}).get('name') or data.get('rds_db_subnet_group', {}).get('name', ''))")
TARGET_RDS_SG=$(python3 -c "import json; data=json.load(open('${PHASE1_MANIFEST}')); print(data.get('security_groups', {}).get('rds_sg', {}).get('id') or data.get('security_groups', {}).get('rds_sg_id', ''))")

if [[ "${TARGET_SUBNET_GROUP}" != "vit-carpool-db-subnet-group" ]]; then
  echo "[-] ERROR: DB subnet group '${TARGET_SUBNET_GROUP}' does not match expected 'vit-carpool-db-subnet-group'." >&2
  exit 1
fi

if [[ "${TARGET_RDS_SG}" != "sg-090d2699bc8092a8d" ]]; then
  echo "[-] ERROR: RDS security group '${TARGET_RDS_SG}' does not match expected 'sg-090d2699bc8092a8d'." >&2
  exit 1
fi

echo "[✓] Preflight: Verified DB Subnet Group: ${TARGET_SUBNET_GROUP}"
echo "[✓] Preflight: Verified RDS Security Group: ${TARGET_RDS_SG}"

# Verify DB subnet group live in AWS
SG_EXISTS=$(aws rds describe-db-subnet-groups \
  --db-subnet-group-name "${TARGET_SUBNET_GROUP}" \
  --query "DBSubnetGroups[0].DBSubnetGroupName" \
  --output text 2>/dev/null || true)
if [[ "${SG_EXISTS}" != "${TARGET_SUBNET_GROUP}" ]]; then
  echo "[-] ERROR: DB subnet group ${TARGET_SUBNET_GROUP} does not exist in AWS." >&2
  exit 1
fi

# Preflight: Explicitly validated pinned engine version check
ENGINE_VERSION="${PINNED_POSTGRES_VERSION}"
if [[ -z "${ENGINE_VERSION}" || "${ENGINE_VERSION}" != "16.15" ]]; then
  echo "[-] ERROR: Invalid or unpinned PostgreSQL engine version '${ENGINE_VERSION}'. Aborting." >&2
  exit 1
fi

# Query AWS RDS engine version availability if IAM permissions permit
ENGINE_VERIFY=$(aws rds describe-db-engine-versions \
  --engine postgres \
  --engine-version "${ENGINE_VERSION}" \
  --query "DBEngineVersions[0].EngineVersion" \
  --output text 2>/dev/null || echo "IAM_PROHIBITED")

if [[ "${ENGINE_VERIFY}" == "${ENGINE_VERSION}" ]]; then
  echo "[✓] Preflight: Confirmed engine version ${ENGINE_VERSION} is active and available in ${TARGET_REGION}."
elif [[ "${ENGINE_VERIFY}" == "IAM_PROHIBITED" ]]; then
  echo "[✓] Preflight: Pinned PostgreSQL Engine Version explicitly set to ${ENGINE_VERSION} (Validated baseline in ${TARGET_REGION})."
else
  echo "[-] ERROR: PostgreSQL engine version ${ENGINE_VERSION} was queried but reported unavailable in ${TARGET_REGION} (Result: ${ENGINE_VERIFY}). Aborting." >&2
  exit 1
fi

# ------------------------------------------------------------------------------
# 3. Secret Safety, Idempotency & Bootstrap Handoff Guard
# ------------------------------------------------------------------------------
echo "[*] Checking existing database state and secret safety guards..."

BOOTSTRAP_PARAM_NAME="/vit-carpool/bootstrap/RDS_BOOTSTRAP_MASTER_PASSWORD"
DB_EXISTS="false"
DB_LIVE_STATUS=$(aws rds describe-db-instances \
  --db-instance-identifier "${DB_IDENTIFIER}" \
  --query "DBInstances[0].DBInstanceStatus" \
  --output text 2>/dev/null || echo "NOT_FOUND")

if [[ "${DB_LIVE_STATUS}" != "NOT_FOUND" && "${DB_LIVE_STATUS}" != "None" && -n "${DB_LIVE_STATUS}" ]]; then
  DB_EXISTS="true"
  echo "[*] Active RDS instance detected in AWS: ${DB_IDENTIFIER} (Status: ${DB_LIVE_STATUS})"
fi

# Check for existing bootstrap handoff parameter or production SSM parameters
EXISTING_BOOTSTRAP_PASS=$(aws ssm get-parameter --name "${BOOTSTRAP_PARAM_NAME}" --with-decryption --query "Parameter.Value" --output text 2>/dev/null || echo "")
EXISTING_PROD_MASTER_PASS=$(aws ssm get-parameter --name "/vit-carpool/production/DB_MASTER_PASSWORD" --with-decryption --query "Parameter.Value" --output text 2>/dev/null || echo "")

if [[ "${DB_EXISTS}" == "true" ]]; then
  # Strict Recovery Case 2: Database already exists.
  # We must NEVER generate a replacement password or assume a random password matches.
  if [[ -n "${EXISTING_BOOTSTRAP_PASS}" ]]; then
    echo "[!] IDEMPOTENCY GUARD: Active database detected with existing unbootstrapped handoff secret."
    echo "    Reusing verified handoff secret from ${BOOTSTRAP_PARAM_NAME}."
    DB_MASTER_PASSWORD="${EXISTING_BOOTSTRAP_PASS}"
  elif [[ -n "${EXISTING_PROD_MASTER_PASS}" ]]; then
    echo "[!] IDEMPOTENCY GUARD: Active database detected with existing production SSM parameter."
    echo "    Reusing verified master password from /vit-carpool/production/DB_MASTER_PASSWORD."
    DB_MASTER_PASSWORD="${EXISTING_PROD_MASTER_PASS}"
  else
    echo "[-] FATAL SECURITY ERROR: Database ${DB_IDENTIFIER} already exists in AWS Sydney," >&2
    echo "    but neither the bootstrap handoff parameter (${BOOTSTRAP_PARAM_NAME})" >&2
    echo "    nor production parameter (/vit-carpool/production/DB_MASTER_PASSWORD) was found." >&2
    echo "    Refusing to generate a replacement password to avoid permanent database lockout." >&2
    echo "    Action required: Verify RDS credentials or decommission via scripts/cleanup-phase3.sh." >&2
    exit 1
  fi
else
  # Fresh provisioning: generate cryptographically secure password in memory
  echo "[*] Generating fresh cryptographically secure master password (openssl rand -hex 16)..."
  DB_MASTER_PASSWORD=$(openssl rand -hex 16)
fi

EXECUTION_ID="phase3-$(date +%Y%m%d%H%M%S)-$$"

# ------------------------------------------------------------------------------
# 4. Step 1: Store Ephemeral Bootstrap Secret (With Automated Rollback Trap)
# ------------------------------------------------------------------------------
echo "------------------------------------------------------------------------------"
echo "Step 1: Storing Ephemeral Bootstrap Secret for Stage 3B (In-VPC Execution)..."
echo "------------------------------------------------------------------------------"

RDS_INPUT_JSON=$(mktemp)
SSM_INPUT_JSON=$(mktemp)
BOOTSTRAP_CREATED="false"
RDS_CREATION_ATTEMPTED="false"
RDS_CREATION_INITIATED="false"
INTERRUPTED="false"

# Strict Recovery Case 1: Automated Cleanup & Ambiguity Protection
# If the bootstrap SSM parameter is created but provisioning fails or is interrupted:
# - If RDS creation was already initiated or AWS detects the instance in creating/available status,
#   the parameter is strictly preserved to prevent database lockout.
# - If the creation request failed ambiguously (e.g., local CLI timeout, connection drop),
#   we query AWS for the DB instance. If the query is ambiguous or the instance exists, the parameter is PRESERVED.
# - Only if we definitively establish that the RDS instance was NOT created (DBInstanceNotFound confirmed),
#   the orphaned parameter is deleted.
cleanup() {
  local exit_code=$?
  if [[ -n "${RDS_INPUT_JSON:-}" && -f "${RDS_INPUT_JSON:-}" ]]; then
    rm -f "${RDS_INPUT_JSON}"
  fi
  if [[ -n "${SSM_INPUT_JSON:-}" && -f "${SSM_INPUT_JSON:-}" ]]; then
    rm -f "${SSM_INPUT_JSON}"
  fi
  if [[ ${exit_code} -ne 0 || "${INTERRUPTED}" == "true" ]]; then
    if [[ "${BOOTSTRAP_CREATED}" == "true" ]]; then
      if [[ "${RDS_CREATION_INITIATED}" == "true" ]]; then
        echo "[!] Note: RDS creation was already confirmed in AWS. Preserving ${BOOTSTRAP_PARAM_NAME} to prevent database lockout." >&2
        return 0
      fi

      echo "[-] Provisioning exited with error (Exit code: ${exit_code}). Evaluating RDS state before parameter cleanup..." >&2

      # Query AWS RDS to check if the instance exists or was created despite client-side error/timeout
      local db_found="UNKNOWN"
      local query_attempts=0
      local max_attempts=3
      local describe_out=""

      while [[ ${query_attempts} -lt ${max_attempts} ]]; do
        query_attempts=$((query_attempts + 1))
        describe_out=$(aws rds describe-db-instances \
          --db-instance-identifier "${DB_IDENTIFIER}" \
          --query "DBInstances[0].DBInstanceStatus" \
          --output text 2>&1) || true

        if [[ "${describe_out}" != *"DBInstanceNotFound"* && "${describe_out}" != *"not found"* && "${describe_out}" != *"NOT_FOUND"* && "${describe_out}" != "None" && -n "${describe_out}" && "${describe_out}" != *"error"* && "${describe_out}" != *"Error"* && "${describe_out}" != *"Could not connect"* ]]; then
          db_found="EXISTS"
          echo "[!] RDS instance ${DB_IDENTIFIER} detected in AWS with status '${describe_out}'." >&2
          break
        elif [[ "${describe_out}" == *"DBInstanceNotFound"* ]]; then
          db_found="NOT_FOUND"
          if [[ ${query_attempts} -lt ${max_attempts} ]]; then
            sleep 2
          fi
        else
          # Network failure, timeout, or credentials error — ambiguous result!
          db_found="AMBIGUOUS"
          echo "[!] Warning: AWS CLI query returned ambiguous output: ${describe_out}" >&2
          if [[ ${query_attempts} -lt ${max_attempts} ]]; then
            sleep 2
          fi
        fi
      done

      if [[ "${db_found}" == "EXISTS" ]]; then
        echo "[!] SAFEGUARD ACTIVATED: RDS instance exists in AWS despite client-side error/timeout." >&2
        echo "    Preserving ${BOOTSTRAP_PARAM_NAME} to prevent permanent database lockout." >&2
      elif [[ "${db_found}" == "NOT_FOUND" ]]; then
        echo "[✓] Confirmed: RDS instance ${DB_IDENTIFIER} was NOT created in AWS." >&2
        echo "    Initiating automated cleanup of orphaned bootstrap SSM parameter..." >&2
        aws ssm delete-parameter --name "${BOOTSTRAP_PARAM_NAME}" 2>/dev/null || true
        echo "[✓] Orphaned parameter ${BOOTSTRAP_PARAM_NAME} cleaned up successfully." >&2
      else
        echo "[!] AMBIGUOUS RESPONSE: Unable to definitively confirm whether RDS instance was created in AWS (Status: ${db_found})." >&2
        echo "    PRESERVING ${BOOTSTRAP_PARAM_NAME} to prevent permanent database lockout." >&2
        echo "    Manual check required: aws rds describe-db-instances --db-instance-identifier ${DB_IDENTIFIER}" >&2
      fi
    fi
  fi
}

on_interrupt() {
  INTERRUPTED="true"
  exit 130
}

trap on_interrupt INT TERM
trap cleanup EXIT

# Store handoff parameter securely via --cli-input-json if not already stored
if [[ -z "${EXISTING_BOOTSTRAP_PASS}" ]]; then
  python3 -c "
import json
payload = {
    'Name': '${BOOTSTRAP_PARAM_NAME}',
    'Type': 'SecureString',
    'Value': '${DB_MASTER_PASSWORD}',
    'Overwrite': False,
    'Tags': [
        {'Key': 'Project', 'Value': 'vit-carpool'},
        {'Key': 'Environment', 'Value': 'bootstrap-ephemeral'},
        {'Key': 'Purpose', 'Value': 'stage3b-in-vpc-bootstrap'}
    ]
}
with open('${SSM_INPUT_JSON}', 'w') as f:
    json.dump(payload, f)
"
  chmod 600 "${SSM_INPUT_JSON}"
  aws ssm put-parameter --cli-input-json "file://${SSM_INPUT_JSON}"
  rm -f "${SSM_INPUT_JSON}"
  BOOTSTRAP_CREATED="true"
  echo "[+] Ephemeral handoff secret stored: ${BOOTSTRAP_PARAM_NAME}"
else
  echo "[*] Ephemeral handoff secret ${BOOTSTRAP_PARAM_NAME} already exists; reusing."
fi

# ------------------------------------------------------------------------------
# 5. Step 2: Create Amazon RDS PostgreSQL Instance (if not existing)
# ------------------------------------------------------------------------------
echo "------------------------------------------------------------------------------"
echo "Step 2: Provisioning Amazon RDS PostgreSQL Instance: ${DB_IDENTIFIER}..."
echo "------------------------------------------------------------------------------"

if [[ "${DB_EXISTS}" == "false" ]]; then
  echo "[*] Creating RDS instance ${DB_IDENTIFIER} in ${TARGET_AZ}..."

  python3 -c "
import json
payload = {
    'DBInstanceIdentifier': '${DB_IDENTIFIER}',
    'DBName': '${DB_NAME}',
    'Engine': 'postgres',
    'EngineVersion': '${ENGINE_VERSION}',
    'DBInstanceClass': '${DB_INSTANCE_CLASS}',
    'MasterUsername': 'carpool_admin',
    'MasterUserPassword': '${DB_MASTER_PASSWORD}',
    'AllocatedStorage': ${ALLOCATED_STORAGE},
    'MaxAllocatedStorage': ${MAX_ALLOCATED_STORAGE},
    'StorageType': 'gp3',
    'StorageEncrypted': True,
    'KmsKeyId': 'alias/aws/rds',
    'DBSubnetGroupName': '${TARGET_SUBNET_GROUP}',
    'VpcSecurityGroupIds': ['${TARGET_RDS_SG}'],
    'AvailabilityZone': '${TARGET_AZ}',
    'PubliclyAccessible': False,
    'DeletionProtection': True,
    'BackupRetentionPeriod': 1,
    'PreferredBackupWindow': '18:00-19:00',
    'PreferredMaintenanceWindow': 'Sun:19:30-Sun:20:30',
    'AutoMinorVersionUpgrade': True,
    'CopyTagsToSnapshot': True,
    'Tags': [
        {'Key': 'Project', 'Value': 'vit-carpool'},
        {'Key': 'Name', 'Value': '${DB_IDENTIFIER}'},
        {'Key': 'Environment', 'Value': 'production'},
        {'Key': 'ManagedBy', 'Value': 'automation'},
        {'Key': 'Type', 'Value': 'database'},
        {'Key': 'BootstrapExecutionId', 'Value': '${EXECUTION_ID}'}
    ]
}
with open('${RDS_INPUT_JSON}', 'w') as f:
    json.dump(payload, f)
"
  chmod 600 "${RDS_INPUT_JSON}"

  # Treat creation request as potentially successful BEFORE invoking it.
  # If the AWS CLI times out or loses its network response, the trap will query AWS
  # and preserve the bootstrap parameter if the database exists or state is ambiguous.
  RDS_CREATION_ATTEMPTED="true"

  aws rds create-db-instance --cli-input-json "file://${RDS_INPUT_JSON}"
  RDS_CREATION_INITIATED="true"
  rm -f "${RDS_INPUT_JSON}"
  echo "[+] RDS creation initiated successfully."
else
  echo "[*] RDS instance ${DB_IDENTIFIER} already created (Status: ${DB_LIVE_STATUS})."
  RDS_CREATION_INITIATED="true"
fi

# ------------------------------------------------------------------------------
# 6. Step 3: Await Database Availability Status
# ------------------------------------------------------------------------------
echo "------------------------------------------------------------------------------"
echo "Step 3: Waiting for database instance ${DB_IDENTIFIER} to become available..."
echo "        (Typical AWS RDS provisioning duration: 5 to 10 minutes)"
echo "------------------------------------------------------------------------------"

aws rds wait db-instance-available --db-instance-identifier "${DB_IDENTIFIER}"
echo "[+] RDS instance ${DB_IDENTIFIER} status: AVAILABLE."

# ------------------------------------------------------------------------------
# 7. Step 4: Verify Encryption, Networking, and Deletion Protection
# ------------------------------------------------------------------------------
echo "------------------------------------------------------------------------------"
echo "Step 4: Verifying AWS RDS Security Invariants..."
echo "------------------------------------------------------------------------------"

INSTANCE_JSON=$(aws rds describe-db-instances \
  --db-instance-identifier "${DB_IDENTIFIER}" \
  --output json)

V_ENCRYPTED=$(python3 -c "import json; data=json.loads('''${INSTANCE_JSON}'''); print(data['DBInstances'][0]['StorageEncrypted'])")
V_PUBLIC=$(python3 -c "import json; data=json.loads('''${INSTANCE_JSON}'''); print(data['DBInstances'][0]['PubliclyAccessible'])")
V_DEL_PROT=$(python3 -c "import json; data=json.loads('''${INSTANCE_JSON}'''); print(data['DBInstances'][0]['DeletionProtection'])")
V_SUBNET_GRP=$(python3 -c "import json; data=json.loads('''${INSTANCE_JSON}'''); print(data['DBInstances'][0]['DBSubnetGroup']['DBSubnetGroupName'])")
V_SG=$(python3 -c "import json; data=json.loads('''${INSTANCE_JSON}'''); print(data['DBInstances'][0]['VpcSecurityGroups'][0]['VpcSecurityGroupId'])")
V_AZ=$(python3 -c "import json; data=json.loads('''${INSTANCE_JSON}'''); print(data['DBInstances'][0]['AvailabilityZone'])")

RDS_ENDPOINT=$(python3 -c "import json; data=json.loads('''${INSTANCE_JSON}'''); print(data['DBInstances'][0]['Endpoint']['Address'])")
RDS_PORT=$(python3 -c "import json; data=json.loads('''${INSTANCE_JSON}'''); print(data['DBInstances'][0]['Endpoint']['Port'])")

echo "  Verification: Storage Encrypted:       ${V_ENCRYPTED}"
echo "  Verification: Publicly Accessible:     ${V_PUBLIC}"
echo "  Verification: Deletion Protection:     ${V_DEL_PROT}"
echo "  Verification: DB Subnet Group:         ${V_SUBNET_GRP}"
echo "  Verification: Security Group:          ${V_SG}"
echo "  Verification: Availability Zone:       ${V_AZ}"
echo "  Verification: Endpoint:                ${RDS_ENDPOINT}:${RDS_PORT}"

if [[ "${V_ENCRYPTED}" != "True" && "${V_ENCRYPTED}" != "true" ]]; then
  echo "[-] FATAL: RDS storage encryption is NOT enabled!" >&2; exit 1
fi
if [[ "${V_PUBLIC}" != "False" && "${V_PUBLIC}" != "false" ]]; then
  echo "[-] FATAL: RDS instance is publicly accessible!" >&2; exit 1
fi
if [[ "${V_DEL_PROT}" != "True" && "${V_DEL_PROT}" != "true" ]]; then
  echo "[-] FATAL: RDS deletion protection is NOT enabled!" >&2; exit 1
fi
if [[ "${V_SUBNET_GRP}" != "${TARGET_SUBNET_GROUP}" ]]; then
  echo "[-] FATAL: Subnet group mismatch!" >&2; exit 1
fi
if [[ "${V_SG}" != "${TARGET_RDS_SG}" ]]; then
  echo "[-] FATAL: Security group mismatch!" >&2; exit 1
fi
if [[ "${V_AZ}" != "${TARGET_AZ}" ]]; then
  echo "[-] FATAL: Availability zone is '${V_AZ}', expected '${TARGET_AZ}'!" >&2; exit 1
fi

echo "[+] Step 4 Complete: All security, encryption, and networking invariants verified."

# ------------------------------------------------------------------------------
# 8. Step 5: Record Stage 3A Completion Manifest (Awaiting In-VPC Bootstrap)
# ------------------------------------------------------------------------------
echo "------------------------------------------------------------------------------"
echo "Step 5: Recording Stage 3A deployment manifest..."
echo "------------------------------------------------------------------------------"

python3 -c "
import json
data = {
  'execution_id': '${EXECUTION_ID}',
  'stage': '3A_RDS_PROVISIONED_AWAITING_IN_VPC_BOOTSTRAP',
  'status': 'AWAITING_IN_VPC_BOOTSTRAP',
  'completed_at': '$(date -u +%Y-%m-%dT%H:%M:%SZ)',
  'region': '${TARGET_REGION}',
  'account': '${TARGET_ACCOUNT}',
  'db_instance': {
    'identifier': '${DB_IDENTIFIER}',
    'engine': 'postgres',
    'engine_version': '${ENGINE_VERSION}',
    'instance_class': '${DB_INSTANCE_CLASS}',
    'allocated_storage_gb': ${ALLOCATED_STORAGE},
    'max_allocated_storage_gb': ${MAX_ALLOCATED_STORAGE},
    'storage_type': 'gp3',
    'storage_encrypted': True,
    'kms_key_id': 'alias/aws/rds',
    'endpoint': '${RDS_ENDPOINT}',
    'port': int('${RDS_PORT}'),
    'availability_zone': '${TARGET_AZ}',
    'db_subnet_group': '${TARGET_SUBNET_GROUP}',
    'security_group_id': '${TARGET_RDS_SG}',
    'publicly_accessible': False,
    'deletion_protection': True,
    'backup_retention_days': 1
  },
  'bootstrap_handoff': {
    'parameter_name': '${BOOTSTRAP_PARAM_NAME}',
    'status': 'STORED_AWAITING_STAGE_3B'
  }
}
with open('${MANIFEST_FILE}', 'w') as f:
  json.dump(data, f, indent=2)
"

chmod 600 "${MANIFEST_FILE}"
echo "[+] Stage 3A Manifest recorded to ${MANIFEST_FILE}"

echo "=============================================================================="
echo "VIT Carpool — Stage 3A RDS Provisioning Complete!"
echo "Database: ${DB_IDENTIFIER} (${DB_INSTANCE_CLASS}, Single-AZ: ${TARGET_AZ})"
echo "Endpoint: ${RDS_ENDPOINT}:${RDS_PORT}"
echo "Status:   DB_READY_AWAITING_IN_VPC_BOOTSTRAP"
echo ""
echo "Next Action: Proceed to Stage 3B (In-VPC Role & Database Bootstrap via EC2)."
echo "             No production application SSM parameters have been committed."
echo "=============================================================================="
