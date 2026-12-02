#!/usr/bin/env bash
# ==============================================================================
# VIT Carpool - Phase 1 AWS Networking & VPC Architecture Cleanup / Rollback
# Target: AWS Sydney (ap-southeast-2) | Account: 575936991768
# Role: VITCarpoolDeployerRole
# ==============================================================================
set -euo pipefail
export AWS_PAGER=""

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MANIFEST_FILE="${SCRIPT_DIR}/../.phase1-manifest.json"

TARGET_ACCOUNT="575936991768"
TARGET_REGION="ap-southeast-2"
PROJECT_TAG="vit-carpool"
DEPLOYER_ROLE_ARN="arn:aws:iam::${TARGET_ACCOUNT}:role/VITCarpoolDeployerRole"

echo "=============================================================================="
echo "VIT Carpool — Phase 1 Infrastructure Cleanup & Rollback"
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
  echo "[*] Current identity (${CURRENT_ARN}) is not VITCarpoolDeployerRole. Assuming deployer role..."
  ASSUME_OUTPUT=$(aws sts assume-role \
    --role-arn "${DEPLOYER_ROLE_ARN}" \
    --role-session-name "phase1-cleanup-$(date +%s)" \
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
# 2. Manifest Verification & Safety Invariants
# ------------------------------------------------------------------------------
if [[ ! -f "${MANIFEST_FILE}" ]]; then
  echo "[-] ERROR: Manifest file ${MANIFEST_FILE} not found."
  echo "    Cannot guarantee safe scoped cleanup without ownership manifest." >&2
  exit 1
fi

DEFAULT_VPC_ID=$(aws ec2 describe-vpcs \
  --filters "Name=is-default,Values=true" \
  --query "Vpcs[0].VpcId" \
  --output text)
echo "[*] Default VPC is ${DEFAULT_VPC_ID} (PROTECTED: will never be deleted)."

# Read resource identifiers from manifest
read_manifest() {
  local path="$1"
  python3 -c "
import json
with open('${MANIFEST_FILE}') as f:
    data = json.load(f)
keys = '${path}'.split('.')
val = data
for k in keys:
    if isinstance(val, dict):
        val = val.get(k, '')
    else:
        val = ''
        break
print(val if val is not None else '')
"
}

VPC_ID=$(read_manifest "vpc.id")
IGW_ID=$(read_manifest "internet_gateway.id")
PUBLIC_SUBNET_ID=$(read_manifest "subnets.public_1a.id")
PRIVATE_SUBNET_1A_ID=$(read_manifest "subnets.private_db_1a.id")
PRIVATE_SUBNET_1B_ID=$(read_manifest "subnets.private_db_1b.id")
PUBLIC_RT_ID=$(read_manifest "route_tables.public_rt.id")
PRIVATE_RT_ID=$(read_manifest "route_tables.private_rt.id")
S3_VPCE_ID=$(read_manifest "vpc_endpoints.s3_gateway.id")
DB_SUBNET_GROUP_NAME=$(read_manifest "db_subnet_group.name")
EC2_SG_ID=$(read_manifest "security_groups.ec2_sg.id")
RDS_SG_ID=$(read_manifest "security_groups.rds_sg.id")

# Absolute Guard against default VPC deletion
if [[ "${VPC_ID}" == "${DEFAULT_VPC_ID}" ]] || [[ -z "${VPC_ID}" && -z "${EC2_SG_ID}" ]]; then
  echo "[-] CRITICAL ERROR: Manifest VPC matches Default VPC (${DEFAULT_VPC_ID}) or is empty. Aborting immediately." >&2
  exit 1
fi

echo "[*] Target Resources for Rollback:"
echo "    - RDS Security Group:       ${RDS_SG_ID:-none}"
echo "    - EC2 Security Group:       ${EC2_SG_ID:-none}"
echo "    - RDS DB Subnet Group:      ${DB_SUBNET_GROUP_NAME:-none}"
echo "    - S3 VPC Endpoint:          ${S3_VPCE_ID:-none}"
echo "    - Public Route Table:       ${PUBLIC_RT_ID:-none}"
echo "    - Private Route Table:      ${PRIVATE_RT_ID:-none}"
echo "    - Public Subnet:            ${PUBLIC_SUBNET_ID:-none}"
echo "    - Private DB Subnet 1a:     ${PRIVATE_SUBNET_1A_ID:-none}"
echo "    - Private DB Subnet 1b:     ${PRIVATE_SUBNET_1B_ID:-none}"
echo "    - Internet Gateway:         ${IGW_ID:-none}"
echo "    - VPC:                      ${VPC_ID:-none}"

# ------------------------------------------------------------------------------
# 3. Step 1: Revoke SG Cross-References & Delete Security Groups
# ------------------------------------------------------------------------------
if [[ -n "${RDS_SG_ID}" ]]; then
  echo "[*] Revoking cross-group ingress on RDS Security Group (${RDS_SG_ID})..."
  aws ec2 revoke-security-group-ingress \
    --group-id "${RDS_SG_ID}" \
    --protocol tcp \
    --port 5432 \
    --source-group "${EC2_SG_ID}" 2>/dev/null || echo "    (Ingress rule already removed or not present)"

  echo "[*] Deleting RDS Security Group (${RDS_SG_ID})..."
  aws ec2 delete-security-group --group-id "${RDS_SG_ID}" 2>/dev/null || echo "    (RDS SG already deleted)"
  echo "[+] RDS SG removed."
fi

if [[ -n "${EC2_SG_ID}" ]]; then
  echo "[*] Deleting EC2 Security Group (${EC2_SG_ID})..."
  aws ec2 delete-security-group --group-id "${EC2_SG_ID}" 2>/dev/null || echo "    (EC2 SG already deleted)"
  echo "[+] EC2 SG removed."
fi

# ------------------------------------------------------------------------------
# 4. Step 2: Delete RDS DB Subnet Group
# ------------------------------------------------------------------------------
if [[ -n "${DB_SUBNET_GROUP_NAME}" ]]; then
  echo "[*] Deleting RDS DB Subnet Group (${DB_SUBNET_GROUP_NAME})..."
  aws rds delete-db-subnet-group --db-subnet-group-name "${DB_SUBNET_GROUP_NAME}" 2>/dev/null || echo "    (DB Subnet Group already deleted)"
  echo "[+] DB Subnet Group removed."
fi

# ------------------------------------------------------------------------------
# 5. Step 3: Delete S3 Gateway VPC Endpoint
# ------------------------------------------------------------------------------
if [[ -n "${S3_VPCE_ID}" ]]; then
  echo "[*] Deleting S3 Gateway VPC Endpoint (${S3_VPCE_ID})..."
  aws ec2 delete-vpc-endpoints --vpc-endpoint-ids "${S3_VPCE_ID}" 2>/dev/null || echo "    (S3 Endpoint already deleted)"
  echo "[+] S3 VPC Endpoint removed."
fi

# ------------------------------------------------------------------------------
# 6. Step 4: Disassociate & Delete Route Tables
# ------------------------------------------------------------------------------
# Disassociate any active associations on public and private route tables
for RT_ID in "${PUBLIC_RT_ID}" "${PRIVATE_RT_ID}"; do
  if [[ -n "${RT_ID}" ]]; then
    ASSOC_IDS=$(aws ec2 describe-route-tables \
      --route-table-ids "${RT_ID}" \
      --query "RouteTables[0].Associations[?!Main].RouteTableAssociationId" \
      --output text 2>/dev/null || true)
    for A_ID in ${ASSOC_IDS}; do
      if [[ "${A_ID}" != "None" && -n "${A_ID}" ]]; then
        echo "[*] Disassociating route table association ${A_ID}..."
        aws ec2 disassociate-route-table --association-id "${A_ID}" 2>/dev/null || true
      fi
    done
  fi
done

if [[ -n "${PUBLIC_RT_ID}" ]]; then
  echo "[*] Deleting Public Route Table (${PUBLIC_RT_ID})..."
  aws ec2 delete-route-table --route-table-id "${PUBLIC_RT_ID}" 2>/dev/null || echo "    (Public RT already deleted)"
fi

if [[ -n "${PRIVATE_RT_ID}" ]]; then
  echo "[*] Deleting Private Route Table (${PRIVATE_RT_ID})..."
  aws ec2 delete-route-table --route-table-id "${PRIVATE_RT_ID}" 2>/dev/null || echo "    (Private RT already deleted)"
fi
echo "[+] Route tables removed."

# ------------------------------------------------------------------------------
# 7. Step 5: Delete Subnets
# ------------------------------------------------------------------------------
for S_ID in "${PUBLIC_SUBNET_ID}" "${PRIVATE_SUBNET_1A_ID}" "${PRIVATE_SUBNET_1B_ID}"; do
  if [[ -n "${S_ID}" ]]; then
    echo "[*] Deleting Subnet ${S_ID}..."
    aws ec2 delete-subnet --subnet-id "${S_ID}" 2>/dev/null || echo "    (Subnet ${S_ID} already deleted)"
  fi
done
echo "[+] Subnets removed."

# ------------------------------------------------------------------------------
# 8. Step 6: Detach & Delete Internet Gateway
# ------------------------------------------------------------------------------
if [[ -n "${IGW_ID}" && -n "${VPC_ID}" ]]; then
  echo "[*] Detaching Internet Gateway (${IGW_ID}) from VPC (${VPC_ID})..."
  aws ec2 detach-internet-gateway --internet-gateway-id "${IGW_ID}" --vpc-id "${VPC_ID}" 2>/dev/null || echo "    (IGW already detached)"
  
  echo "[*] Deleting Internet Gateway (${IGW_ID})..."
  aws ec2 delete-internet-gateway --internet-gateway-id "${IGW_ID}" 2>/dev/null || echo "    (IGW already deleted)"
  echo "[+] Internet Gateway removed."
fi

# ------------------------------------------------------------------------------
# 9. Step 7: Delete Custom VPC
# ------------------------------------------------------------------------------
if [[ -n "${VPC_ID}" && "${VPC_ID}" != "${DEFAULT_VPC_ID}" ]]; then
  echo "[*] Deleting Custom VPC (${VPC_ID})..."
  aws ec2 delete-vpc --vpc-id "${VPC_ID}"
  echo "[+] Custom VPC removed."
fi

# ------------------------------------------------------------------------------
# 10. Archive / Remove Manifest
# ------------------------------------------------------------------------------
ARCHIVE_MANIFEST="${SCRIPT_DIR}/../.phase1-manifest-cleaned-$(date +%s).json"
mv "${MANIFEST_FILE}" "${ARCHIVE_MANIFEST}"
echo "[+] Manifest archived to ${ARCHIVE_MANIFEST}"

echo "=============================================================================="
echo "[✓] Phase 1 Infrastructure Cleanup & Rollback COMPLETED SUCCESSFULLY!"
echo "    Default VPC (${DEFAULT_VPC_ID}) remains completely unaffected."
echo "=============================================================================="

