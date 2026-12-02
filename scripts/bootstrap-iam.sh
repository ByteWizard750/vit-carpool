#!/usr/bin/env bash
# ==============================================================================
# VIT Carpool - Secure IAM Bootstrap Script
# Target: AWS Sydney (ap-southeast-2) | Account: 575936991768
# Idempotent bootstrap with ownership tracking and collision safety
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXPECTED_ACCOUNT="575936991768"
EXPECTED_REGION="ap-southeast-2"
MANIFEST_FILE="${SCRIPT_DIR}/.iam-bootstrap-manifest.json"

echo "============================================================"
echo " Starting VIT Carpool IAM Bootstrap"
echo " Date: $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
echo " Target Region: ${EXPECTED_REGION}"
echo " Expected Account: ${EXPECTED_ACCOUNT}"
echo "============================================================"

# Pre-flight 1: Validate active identity & account
ACTIVE_ACCOUNT=$(aws sts get-caller-identity --query 'Account' --output text 2>/dev/null || echo "unauthenticated")
ACTIVE_ARN=$(aws sts get-caller-identity --query 'Arn' --output text 2>/dev/null || echo "unauthenticated")

if [ "${ACTIVE_ACCOUNT}" != "${EXPECTED_ACCOUNT}" ]; then
  echo "[-] FATAL PRE-FLIGHT ERROR: Expected account ${EXPECTED_ACCOUNT}, but active account is '${ACTIVE_ACCOUNT}'!"
  echo "    Aborting bootstrap to prevent creating resources in the wrong account."
  exit 1
fi

echo "[✓] Verified Account ID: *******${ACTIVE_ACCOUNT: -4} (${ACTIVE_ARN})"

# Pre-flight 2: Validate region configuration
CONFIG_REGION="${AWS_REGION:-${AWS_DEFAULT_REGION:-$(aws configure get region 2>/dev/null || echo "")}}"
if [ "${CONFIG_REGION}" != "${EXPECTED_REGION}" ]; then
  echo "[-] FATAL PRE-FLIGHT ERROR: Configured region is '${CONFIG_REGION}', expected '${EXPECTED_REGION}'!"
  echo "    Run: aws configure set default.region ${EXPECTED_REGION}"
  exit 1
fi

echo "[✓] Verified Target Region: ${CONFIG_REGION}"

# Pre-flight 3: Validate policy files exist
for p in "${SCRIPT_DIR}/iam-deployer-trust-policy.json" "${SCRIPT_DIR}/iam-deployer-policy.json" "${SCRIPT_DIR}/iam-runtime-trust-policy.json" "${SCRIPT_DIR}/iam-runtime-policy.json"; do
  if [ ! -f "$p" ]; then
    echo "[-] FATAL ERROR: Required policy file '$p' is missing!"
    exit 1
  fi
done

# Pre-flight 4: Guard against naming collisions with pre-existing resources
# An existing resource must NOT be touched or assumed to belong to this bootstrap
for r in "VITCarpoolDeployerRole" "VITCarpoolEC2RuntimeRole"; do
  if aws iam get-role --role-name "$r" >/dev/null 2>&1; then
    echo "[-] FATAL COLLISION ERROR: IAM role '$r' already exists!"
    echo "    To prevent accidental overwrite or ownership corruption, bootstrap will not modify pre-existing resources."
    echo "    If you intended to re-bootstrap, verify and clean up the existing role first."
    exit 1
  fi
done

if aws iam get-instance-profile --instance-profile-name "VITCarpoolEC2InstanceProfile" >/dev/null 2>&1; then
  echo "[-] FATAL COLLISION ERROR: Instance profile 'VITCarpoolEC2InstanceProfile' already exists! Aborting."
  exit 1
fi

# Generate unique execution ID for verifiable ownership tracking
BOOTSTRAP_EXECUTION_ID="bootstrap-$(date -u +%Y%m%d%H%M%S)-$RANDOM"
echo "[+] Generated unique Bootstrap Execution ID: ${BOOTSTRAP_EXECUTION_ID}"

# Pre-record ownership manifest to ensure rollback/cleanup capability even if bootstrap partially fails
cat <<EOF > "${MANIFEST_FILE}"
{
  "account": "${ACTIVE_ACCOUNT}",
  "region": "${CONFIG_REGION}",
  "bootstrapExecutionId": "${BOOTSTRAP_EXECUTION_ID}",
  "createdAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")",
  "createdRoles": [
    "VITCarpoolDeployerRole",
    "VITCarpoolEC2RuntimeRole"
  ],
  "createdInstanceProfiles": [
    "VITCarpoolEC2InstanceProfile"
  ]
}
EOF
chmod 600 "${MANIFEST_FILE}"
echo "[✓] Ownership tracking manifest pre-recorded to ${MANIFEST_FILE}."

trap 'echo "[-] FATAL: Bootstrap failed during execution! Manifest was recorded for ${BOOTSTRAP_EXECUTION_ID}. Run ./scripts/cleanup-iam.sh to safely tear down partially created resources." >&2' ERR

# ------------------------------------------------------------------------------
# 1. Create VITCarpoolDeployerRole
# ------------------------------------------------------------------------------
echo "[+] Step 1: Creating VITCarpoolDeployerRole..."

aws iam create-role \
  --role-name VITCarpoolDeployerRole \
  --assume-role-policy-document "file://${SCRIPT_DIR}/iam-deployer-trust-policy.json" \
  --description "Least-privilege infrastructure provisioning role for VIT Carpool (Execution: ${BOOTSTRAP_EXECUTION_ID})" \
  --tags \
    Key=Project,Value=vit-carpool \
    Key=BootstrapExecutionId,Value="${BOOTSTRAP_EXECUTION_ID}" \
    Key=ManagedBy,Value=vit-carpool-bootstrap

aws iam put-role-policy \
  --role-name VITCarpoolDeployerRole \
  --policy-name VITCarpoolDeployerPolicy \
  --policy-document "file://${SCRIPT_DIR}/iam-deployer-policy.json"

echo "[✓] VITCarpoolDeployerRole created and scoped."

# ------------------------------------------------------------------------------
# 2. Create VITCarpoolEC2RuntimeRole & Instance Profile
# ------------------------------------------------------------------------------
echo "[+] Step 2: Creating VITCarpoolEC2RuntimeRole..."

aws iam create-role \
  --role-name VITCarpoolEC2RuntimeRole \
  --assume-role-policy-document "file://${SCRIPT_DIR}/iam-runtime-trust-policy.json" \
  --description "Application runtime role for VIT Carpool EC2 containers (Execution: ${BOOTSTRAP_EXECUTION_ID})" \
  --tags \
    Key=Project,Value=vit-carpool \
    Key=BootstrapExecutionId,Value="${BOOTSTRAP_EXECUTION_ID}" \
    Key=ManagedBy,Value=vit-carpool-bootstrap

aws iam put-role-policy \
  --role-name VITCarpoolEC2RuntimeRole \
  --policy-name VITCarpoolEC2RuntimePolicy \
  --policy-document "file://${SCRIPT_DIR}/iam-runtime-policy.json"

aws iam attach-role-policy \
  --role-name VITCarpoolEC2RuntimeRole \
  --policy-arn "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"

echo "[✓] VITCarpoolEC2RuntimeRole created and scoped."

# ------------------------------------------------------------------------------
# 3. Create & Bind VITCarpoolEC2InstanceProfile
# ------------------------------------------------------------------------------
echo "[+] Step 3: Creating and binding VITCarpoolEC2InstanceProfile..."

aws iam create-instance-profile \
  --instance-profile-name VITCarpoolEC2InstanceProfile \
  --tags \
    Key=Project,Value=vit-carpool \
    Key=BootstrapExecutionId,Value="${BOOTSTRAP_EXECUTION_ID}" \
    Key=ManagedBy,Value=vit-carpool-bootstrap

aws iam add-role-to-instance-profile \
  --instance-profile-name VITCarpoolEC2InstanceProfile \
  --role-name VITCarpoolEC2RuntimeRole

echo "[✓] VITCarpoolEC2InstanceProfile bound."

# ------------------------------------------------------------------------------
# 4. Write Explicit Ownership Manifest
# ------------------------------------------------------------------------------
cat <<EOF > "${MANIFEST_FILE}"
{
  "account": "${ACTIVE_ACCOUNT}",
  "region": "${CONFIG_REGION}",
  "bootstrapExecutionId": "${BOOTSTRAP_EXECUTION_ID}",
  "createdAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")",
  "createdRoles": [
    "VITCarpoolDeployerRole",
    "VITCarpoolEC2RuntimeRole"
  ],
  "createdInstanceProfiles": [
    "VITCarpoolEC2InstanceProfile"
  ]
}
EOF
chmod 600 "${MANIFEST_FILE}"
echo "[✓] Ownership tracking manifest written to ${MANIFEST_FILE}."

# ------------------------------------------------------------------------------
# 5. Post-Creation Verification Gate
# ------------------------------------------------------------------------------
echo "[+] Step 5: Executing post-creation verification gate..."
aws iam get-role --role-name VITCarpoolDeployerRole >/dev/null
aws iam get-role --role-name VITCarpoolEC2RuntimeRole >/dev/null
aws iam get-instance-profile --instance-profile-name VITCarpoolEC2InstanceProfile >/dev/null

echo "============================================================"
echo "[✓] IAM BOOTSTRAP COMPLETED SUCCESSFULLY!"
echo "    Execution ID: ${BOOTSTRAP_EXECUTION_ID}"
echo "    Deployer Role: VITCarpoolDeployerRole"
echo "    Runtime Role:  VITCarpoolEC2RuntimeRole"
echo "    Profile:       VITCarpoolEC2InstanceProfile"
echo "============================================================"

