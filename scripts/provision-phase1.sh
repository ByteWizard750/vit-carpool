#!/usr/bin/env bash
# ==============================================================================
# VIT Carpool - Phase 1 AWS Networking & VPC Architecture Provisioning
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
echo "VIT Carpool — Phase 1 Infrastructure Provisioning"
echo "Timestamp: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "Region: ${TARGET_REGION} | Account: ${TARGET_ACCOUNT}"
echo "=============================================================================="

# ------------------------------------------------------------------------------
# 1. Identity & Session Setup (Assume VITCarpoolDeployerRole if not already assumed)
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
    --role-session-name "phase1-provision-$(date +%s)" \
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
# 2. Check for Pre-Existing Resources / Manifest Guard
# ------------------------------------------------------------------------------
if [[ -f "${MANIFEST_FILE}" ]]; then
  echo "[!] Inspecting existing ${MANIFEST_FILE}..."
  MANIFEST_STATUS=$(python3 -c "import json; data=json.load(open('${MANIFEST_FILE}')); print(data.get('status', ''))" 2>/dev/null || true)
  PREV_VPC=$(python3 -c "import json; data=json.load(open('${MANIFEST_FILE}')); print(data.get('vpc', {}).get('id', ''))" 2>/dev/null || true)
  if [[ "${MANIFEST_STATUS}" == "COMPLETED" || "${MANIFEST_STATUS}" == "PROVISIONED" ]]; then
    echo "[-] ERROR: Phase 1 networking is already fully provisioned (VPC: ${PREV_VPC})."
    echo "    Run bash scripts/verify-phase1.sh to inspect or cleanup-phase1.sh to roll back." >&2
    exit 1
  elif [[ "${MANIFEST_STATUS}" == "FAILED_INCOMPLETE" && -n "${PREV_VPC}" ]]; then
    echo "[+] Incomplete manifest detected (${PREV_VPC}). Resuming deployment of remaining resources..."
  fi
fi

# Confirm default VPC is present and will not be touched
DEFAULT_VPC_ID=$(aws ec2 describe-vpcs \
  --filters "Name=is-default,Values=true" \
  --query "Vpcs[0].VpcId" \
  --output text)
echo "[*] Verified Default VPC (${DEFAULT_VPC_ID}) will remain untouched."

# Execution tracking ID
PHASE1_EXECUTION_ID="phase1-$(date -u +%Y%m%d%H%M%S)-$RANDOM"
echo "[+] Phase 1 Execution ID: ${PHASE1_EXECUTION_ID}"

# Initialize local tracking variables
VPC_ID=""
IGW_ID=""
PUBLIC_SUBNET_ID=""
PRIVATE_SUBNET_1A_ID=""
PRIVATE_SUBNET_1B_ID=""
PUBLIC_RT_ID=""
PRIVATE_RT_ID=""
PUBLIC_RT_ASSOC_ID=""
PRIVATE_RT_ASSOC_1A_ID=""
PRIVATE_RT_ASSOC_1B_ID=""
S3_VPCE_ID=""
DB_SUBNET_GROUP_NAME=""
EC2_SG_ID=""
RDS_SG_ID=""

# Trap to record partial manifest on unexpected exit
record_partial_manifest() {
  local exit_code=$?
  if [[ ${exit_code} -ne 0 ]]; then
    echo "[-] SCRIPT FAILED AT STEP. Dumping partial manifest for cleanup..." >&2
    python3 -c "
import json
manifest = {
    'execution_id': '${PHASE1_EXECUTION_ID}',
    'status': 'FAILED_INCOMPLETE',
    'created_at': '$(date -u +%Y-%m-%dT%H:%M:%SZ)',
    'region': '${TARGET_REGION}',
    'account': '${TARGET_ACCOUNT}',
    'vpc': {'id': '${VPC_ID}'},
    'internet_gateway': {'id': '${IGW_ID}'},
    'subnets': {
        'public_1a': '${PUBLIC_SUBNET_ID}',
        'private_db_1a': '${PRIVATE_SUBNET_1A_ID}',
        'private_db_1b': '${PRIVATE_SUBNET_1B_ID}'
    },
    'route_tables': {
        'public_rt': '${PUBLIC_RT_ID}',
        'private_rt': '${PRIVATE_RT_ID}',
        'associations': ['${PUBLIC_RT_ASSOC_ID}', '${PRIVATE_RT_ASSOC_1A_ID}', '${PRIVATE_RT_ASSOC_1B_ID}']
    },
    'vpc_endpoints': {
        's3_gateway': '${S3_VPCE_ID}'
    },
    'db_subnet_group': {
        'name': '${DB_SUBNET_GROUP_NAME}'
    },
    'security_groups': {
        'ec2_sg': '${EC2_SG_ID}',
        'rds_sg': '${RDS_SG_ID}'
    }
}
with open('${MANIFEST_FILE}', 'w') as f:
    json.dump(manifest, f, indent=2)
"
    echo "[-] Partial manifest written to ${MANIFEST_FILE}. Run bash scripts/cleanup-phase1.sh to roll back." >&2
  fi
}
trap record_partial_manifest EXIT

# ------------------------------------------------------------------------------
# 3. Create or Resume Custom VPC (10.0.0.0/16)
# ------------------------------------------------------------------------------
EXISTING_VPC=""
if [[ -f "${MANIFEST_FILE}" ]]; then
  EXISTING_VPC=$(python3 -c "import json; m=json.load(open('${MANIFEST_FILE}')); print(m.get('vpc', {}).get('id', ''))" 2>/dev/null || true)
fi

if [[ -n "${EXISTING_VPC}" ]]; then
  VPC_CHECK=$(aws ec2 describe-vpcs --vpc-ids "${EXISTING_VPC}" --filters "Name=tag:Project,Values=${PROJECT_TAG}" --query "Vpcs[0].VpcId" --output text 2>/dev/null || true)
  if [[ "${VPC_CHECK}" == "${EXISTING_VPC}" ]]; then
    VPC_ID="${EXISTING_VPC}"
    echo "[+] Resuming with existing verified VPC: ${VPC_ID}"
  fi
fi

if [[ -z "${VPC_ID}" ]]; then
  echo "[*] Creating VPC (10.0.0.0/16)..."
  VPC_ID=$(aws ec2 create-vpc \
    --cidr-block "10.0.0.0/16" \
    --tag-specifications "ResourceType=vpc,Tags=[{Key=Project,Value=${PROJECT_TAG}},{Key=Name,Value=vit-carpool-vpc},{Key=Environment,Value=production},{Key=ManagedBy,Value=automation},{Key=Type,Value=network},{Key=BootstrapExecutionId,Value=${PHASE1_EXECUTION_ID}}]" \
    --query "Vpc.VpcId" \
    --output text)
  echo "[+] VPC created: ${VPC_ID}"

  echo "[*] Enabling DNS Support and DNS Hostnames on ${VPC_ID}..."
  aws ec2 modify-vpc-attribute --vpc-id "${VPC_ID}" --enable-dns-support "{\"Value\":true}"
  aws ec2 modify-vpc-attribute --vpc-id "${VPC_ID}" --enable-dns-hostnames "{\"Value\":true}"
fi

# ------------------------------------------------------------------------------
# 4. Create or Resume Internet Gateway
# ------------------------------------------------------------------------------
EXISTING_IGW=""
if [[ -f "${MANIFEST_FILE}" ]]; then
  EXISTING_IGW=$(python3 -c "import json; m=json.load(open('${MANIFEST_FILE}')); print(m.get('internet_gateway', {}).get('id', ''))" 2>/dev/null || true)
fi

if [[ -n "${EXISTING_IGW}" ]]; then
  IGW_CHECK=$(aws ec2 describe-internet-gateways --internet-gateway-ids "${EXISTING_IGW}" --filters "Name=tag:Project,Values=${PROJECT_TAG}" --query "InternetGateways[0].InternetGatewayId" --output text 2>/dev/null || true)
  if [[ "${IGW_CHECK}" == "${EXISTING_IGW}" ]]; then
    IGW_ID="${EXISTING_IGW}"
    echo "[+] Resuming with existing verified Internet Gateway: ${IGW_ID}"
  fi
fi

if [[ -z "${IGW_ID}" ]]; then
  echo "[*] Creating Internet Gateway..."
  IGW_ID=$(aws ec2 create-internet-gateway \
    --tag-specifications "ResourceType=internet-gateway,Tags=[{Key=Project,Value=${PROJECT_TAG}},{Key=Name,Value=vit-carpool-igw},{Key=Environment,Value=production},{Key=ManagedBy,Value=automation},{Key=Type,Value=network},{Key=BootstrapExecutionId,Value=${PHASE1_EXECUTION_ID}}]" \
    --query "InternetGateway.InternetGatewayId" \
    --output text)
  echo "[+] Internet Gateway created: ${IGW_ID}"

  echo "[*] Attaching Internet Gateway to VPC..."
  aws ec2 attach-internet-gateway --internet-gateway-id "${IGW_ID}" --vpc-id "${VPC_ID}"
fi

# ------------------------------------------------------------------------------
# 5. Create Subnets (1 Public, 2 Private DB)
# ------------------------------------------------------------------------------
echo "[*] Creating Public Subnet in ap-southeast-2a (10.0.1.0/24)..."
PUBLIC_SUBNET_ID=$(aws ec2 create-subnet \
  --vpc-id "${VPC_ID}" \
  --cidr-block "10.0.1.0/24" \
  --availability-zone "${TARGET_REGION}a" \
  --tag-specifications "ResourceType=subnet,Tags=[{Key=Project,Value=${PROJECT_TAG}},{Key=Name,Value=vit-carpool-public-subnet-1a},{Key=Environment,Value=production},{Key=ManagedBy,Value=automation},{Key=Type,Value=network},{Key=BootstrapExecutionId,Value=${PHASE1_EXECUTION_ID}}]" \
  --query "Subnet.SubnetId" \
  --output text)
echo "[+] Public Subnet created: ${PUBLIC_SUBNET_ID}"

echo "[*] Enabling auto-assign public IPv4 on ${PUBLIC_SUBNET_ID}..."
aws ec2 modify-subnet-attribute --subnet-id "${PUBLIC_SUBNET_ID}" --map-public-ip-on-launch

echo "[*] Creating Private DB Subnet 1 in ap-southeast-2a (10.0.10.0/24)..."
PRIVATE_SUBNET_1A_ID=$(aws ec2 create-subnet \
  --vpc-id "${VPC_ID}" \
  --cidr-block "10.0.10.0/24" \
  --availability-zone "${TARGET_REGION}a" \
  --tag-specifications "ResourceType=subnet,Tags=[{Key=Project,Value=${PROJECT_TAG}},{Key=Name,Value=vit-carpool-private-db-subnet-1a},{Key=Environment,Value=production},{Key=ManagedBy,Value=automation},{Key=Type,Value=network},{Key=BootstrapExecutionId,Value=${PHASE1_EXECUTION_ID}}]" \
  --query "Subnet.SubnetId" \
  --output text)
echo "[+] Private DB Subnet 1a created: ${PRIVATE_SUBNET_1A_ID}"

echo "[*] Creating Private DB Subnet 2 in ap-southeast-2b (10.0.11.0/24)..."
PRIVATE_SUBNET_1B_ID=$(aws ec2 create-subnet \
  --vpc-id "${VPC_ID}" \
  --cidr-block "10.0.11.0/24" \
  --availability-zone "${TARGET_REGION}b" \
  --tag-specifications "ResourceType=subnet,Tags=[{Key=Project,Value=${PROJECT_TAG}},{Key=Name,Value=vit-carpool-private-db-subnet-1b},{Key=Environment,Value=production},{Key=ManagedBy,Value=automation},{Key=Type,Value=network},{Key=BootstrapExecutionId,Value=${PHASE1_EXECUTION_ID}}]" \
  --query "Subnet.SubnetId" \
  --output text)
echo "[+] Private DB Subnet 1b created: ${PRIVATE_SUBNET_1B_ID}"

# ------------------------------------------------------------------------------
# 6. Route Tables & Associations
# ------------------------------------------------------------------------------
echo "[*] Creating Public Route Table..."
PUBLIC_RT_ID=$(aws ec2 create-route-table \
  --vpc-id "${VPC_ID}" \
  --tag-specifications "ResourceType=route-table,Tags=[{Key=Project,Value=${PROJECT_TAG}},{Key=Name,Value=vit-carpool-public-rt},{Key=Environment,Value=production},{Key=ManagedBy,Value=automation},{Key=Type,Value=network},{Key=BootstrapExecutionId,Value=${PHASE1_EXECUTION_ID}}]" \
  --query "RouteTable.RouteTableId" \
  --output text)
echo "[+] Public Route Table created: ${PUBLIC_RT_ID}"

echo "[*] Adding default route (0.0.0.0/0 -> IGW) to Public Route Table..."
aws ec2 create-route \
  --route-table-id "${PUBLIC_RT_ID}" \
  --destination-cidr-block "0.0.0.0/0" \
  --gateway-id "${IGW_ID}" > /dev/null

echo "[*] Associating Public Subnet with Public Route Table..."
PUBLIC_RT_ASSOC_ID=$(aws ec2 associate-route-table \
  --subnet-id "${PUBLIC_SUBNET_ID}" \
  --route-table-id "${PUBLIC_RT_ID}" \
  --query "AssociationId" \
  --output text)
echo "[+] Public Subnet associated (${PUBLIC_RT_ASSOC_ID})"

echo "[*] Creating Private Route Table (Isolated)..."
PRIVATE_RT_ID=$(aws ec2 create-route-table \
  --vpc-id "${VPC_ID}" \
  --tag-specifications "ResourceType=route-table,Tags=[{Key=Project,Value=${PROJECT_TAG}},{Key=Name,Value=vit-carpool-private-db-rt},{Key=Environment,Value=production},{Key=ManagedBy,Value=automation},{Key=Type,Value=network},{Key=BootstrapExecutionId,Value=${PHASE1_EXECUTION_ID}}]" \
  --query "RouteTable.RouteTableId" \
  --output text)
echo "[+] Private Route Table created: ${PRIVATE_RT_ID}"

echo "[*] Associating Private DB Subnets with Private Route Table..."
PRIVATE_RT_ASSOC_1A_ID=$(aws ec2 associate-route-table \
  --subnet-id "${PRIVATE_SUBNET_1A_ID}" \
  --route-table-id "${PRIVATE_RT_ID}" \
  --query "AssociationId" \
  --output text)
PRIVATE_RT_ASSOC_1B_ID=$(aws ec2 associate-route-table \
  --subnet-id "${PRIVATE_SUBNET_1B_ID}" \
  --route-table-id "${PRIVATE_RT_ID}" \
  --query "AssociationId" \
  --output text)
echo "[+] Private DB Subnets associated (${PRIVATE_RT_ASSOC_1A_ID}, ${PRIVATE_RT_ASSOC_1B_ID})"

# ------------------------------------------------------------------------------
# 7. S3 Gateway VPC Endpoint (Free Primitive)
# ------------------------------------------------------------------------------
echo "[*] Creating S3 Gateway VPC Endpoint..."
S3_VPCE_ID=$(aws ec2 create-vpc-endpoint \
  --vpc-id "${VPC_ID}" \
  --service-name "com.amazonaws.${TARGET_REGION}.s3" \
  --route-table-ids "${PUBLIC_RT_ID}" \
  --tag-specifications "ResourceType=vpc-endpoint,Tags=[{Key=Project,Value=${PROJECT_TAG}},{Key=Name,Value=vit-carpool-s3-endpoint},{Key=Environment,Value=production},{Key=ManagedBy,Value=automation},{Key=Type,Value=network},{Key=BootstrapExecutionId,Value=${PHASE1_EXECUTION_ID}}]" \
  --query "VpcEndpoint.VpcEndpointId" \
  --output text)
echo "[+] S3 Gateway VPC Endpoint created: ${S3_VPCE_ID}"

# ------------------------------------------------------------------------------
# 8. RDS DB Subnet Group
# ------------------------------------------------------------------------------
echo "[*] Creating RDS DB Subnet Group..."
DB_SUBNET_GROUP_NAME="vit-carpool-db-subnet-group"
aws rds create-db-subnet-group \
  --db-subnet-group-name "${DB_SUBNET_GROUP_NAME}" \
  --db-subnet-group-description "Multi-AZ DB subnet group for VIT Carpool PostgreSQL in ap-southeast-2a and 2b" \
  --subnet-ids "${PRIVATE_SUBNET_1A_ID}" "${PRIVATE_SUBNET_1B_ID}" \
  --tags "Key=Project,Value=${PROJECT_TAG}" "Key=Name,Value=vit-carpool-db-subnet-group" "Key=Environment,Value=production" "Key=ManagedBy,Value=automation" "Key=Type,Value=database" "Key=BootstrapExecutionId,Value=${PHASE1_EXECUTION_ID}" > /dev/null
echo "[+] RDS DB Subnet Group created: ${DB_SUBNET_GROUP_NAME}"

# ------------------------------------------------------------------------------
# 9. Security Groups (EC2 & RDS)
# ------------------------------------------------------------------------------
echo "[*] Creating EC2 Security Group..."
EC2_SG_ID=$(aws ec2 create-security-group \
  --group-name "vit-carpool-ec2-sg" \
  --description "Security group for VIT Carpool EC2 application instance" \
  --vpc-id "${VPC_ID}" \
  --tag-specifications "ResourceType=security-group,Tags=[{Key=Project,Value=${PROJECT_TAG}},{Key=Name,Value=vit-carpool-ec2-sg},{Key=Environment,Value=production},{Key=ManagedBy,Value=automation},{Key=Type,Value=network},{Key=BootstrapExecutionId,Value=${PHASE1_EXECUTION_ID}}]" \
  --query "GroupId" \
  --output text)
echo "[+] EC2 Security Group created: ${EC2_SG_ID}"

echo "[*] Adding Cloudflare IPv4 Ingress Rules (Ports 80 & 443)..."
CLOUDFLARE_IPS=(
  "173.245.48.0/20"
  "103.21.244.0/22"
  "103.22.200.0/22"
  "103.31.4.0/22"
  "141.101.64.0/18"
  "108.162.192.0/18"
  "190.93.240.0/20"
  "188.114.96.0/20"
  "197.234.240.0/22"
  "198.41.128.0/17"
  "162.158.0.0/15"
  "104.16.0.0/13"
  "104.24.0.0/14"
  "172.64.0.0/13"
  "131.0.72.0/22"
)

# Prepare rule permissions array for single-call authorization
IP_PERMS=$(python3 -c "
import json
cidrs = '''${CLOUDFLARE_IPS[*]}'''.split()
perms = [
    {
        'IpProtocol': 'tcp',
        'FromPort': 80,
        'ToPort': 80,
        'IpRanges': [{'CidrIp': c, 'Description': 'Cloudflare IPv4 HTTP'} for c in cidrs]
    },
    {
        'IpProtocol': 'tcp',
        'FromPort': 443,
        'ToPort': 443,
        'IpRanges': [{'CidrIp': c, 'Description': 'Cloudflare IPv4 HTTPS'} for c in cidrs]
    }
]
print(json.dumps(perms))
")

aws ec2 authorize-security-group-ingress \
  --group-id "${EC2_SG_ID}" \
  --ip-permissions "${IP_PERMS}" > /dev/null
echo "[+] Ingress authorized for 15 Cloudflare IPv4 ranges on 80/443 (Port 22 closed to internet)"

echo "[*] Creating RDS Security Group..."
RDS_SG_ID=$(aws ec2 create-security-group \
  --group-name "vit-carpool-rds-sg" \
  --description "Security group for VIT Carpool RDS database instance" \
  --vpc-id "${VPC_ID}" \
  --tag-specifications "ResourceType=security-group,Tags=[{Key=Project,Value=${PROJECT_TAG}},{Key=Name,Value=vit-carpool-rds-sg},{Key=Environment,Value=production},{Key=ManagedBy,Value=automation},{Key=Type,Value=database},{Key=BootstrapExecutionId,Value=${PHASE1_EXECUTION_ID}}]" \
  --query "GroupId" \
  --output text)
echo "[+] RDS Security Group created: ${RDS_SG_ID}"

echo "[*] Authorizing PostgreSQL port 5432 ingress from EC2 Security Group (${EC2_SG_ID})..."
aws ec2 authorize-security-group-ingress \
  --group-id "${RDS_SG_ID}" \
  --protocol tcp \
  --port 5432 \
  --source-group "${EC2_SG_ID}" > /dev/null

echo "[*] Revoking default outbound (0.0.0.0/0) rule on RDS Security Group for isolation..."
aws ec2 revoke-security-group-egress \
  --group-id "${RDS_SG_ID}" \
  --protocol all \
  --cidr "0.0.0.0/0" > /dev/null
echo "[+] RDS Security Group isolated with 0.0.0.0/0 egress revoked"

# ------------------------------------------------------------------------------
# 10. Write Final Verified Manifest
# ------------------------------------------------------------------------------
trap - EXIT

python3 -c "
import json
manifest = {
    'execution_id': '${PHASE1_EXECUTION_ID}',
    'status': 'PROVISIONED_SUCCESS',
    'created_at': '$(date -u +%Y-%m-%dT%H:%M:%SZ)',
    'region': '${TARGET_REGION}',
    'account': '${TARGET_ACCOUNT}',
    'vpc': {
        'id': '${VPC_ID}',
        'cidr': '10.0.0.0/16',
        'dns_hostnames': True,
        'dns_support': True
    },
    'internet_gateway': {
        'id': '${IGW_ID}',
        'vpc_id': '${VPC_ID}'
    },
    'subnets': {
        'public_1a': {
            'id': '${PUBLIC_SUBNET_ID}',
            'cidr': '10.0.1.0/24',
            'az': '${TARGET_REGION}a',
            'map_public_ip': True
        },
        'private_db_1a': {
            'id': '${PRIVATE_SUBNET_1A_ID}',
            'cidr': '10.0.10.0/24',
            'az': '${TARGET_REGION}a',
            'map_public_ip': False
        },
        'private_db_1b': {
            'id': '${PRIVATE_SUBNET_1B_ID}',
            'cidr': '10.0.11.0/24',
            'az': '${TARGET_REGION}b',
            'map_public_ip': False
        }
    },
    'route_tables': {
        'public_rt': {
            'id': '${PUBLIC_RT_ID}',
            'associations': ['${PUBLIC_RT_ASSOC_ID}'],
            'routes': ['0.0.0.0/0 -> ${IGW_ID}']
        },
        'private_rt': {
            'id': '${PRIVATE_RT_ID}',
            'associations': ['${PRIVATE_RT_ASSOC_1A_ID}', '${PRIVATE_RT_ASSOC_1B_ID}']
        }
    },
    'vpc_endpoints': {
        's3_gateway': {
            'id': '${S3_VPCE_ID}',
            'service': 'com.amazonaws.${TARGET_REGION}.s3',
            'type': 'Gateway'
        }
    },
    'db_subnet_group': {
        'name': '${DB_SUBNET_GROUP_NAME}',
        'subnets': ['${PRIVATE_SUBNET_1A_ID}', '${PRIVATE_SUBNET_1B_ID}']
    },
    'security_groups': {
        'ec2_sg': {
            'id': '${EC2_SG_ID}',
            'name': 'vit-carpool-ec2-sg'
        },
        'rds_sg': {
            'id': '${RDS_SG_ID}',
            'name': 'vit-carpool-rds-sg'
        }
    }
}
with open('${MANIFEST_FILE}', 'w') as f:
    json.dump(manifest, f, indent=2)
"

echo "=============================================================================="
echo "[✓] Phase 1 Infrastructure Provisioning COMPLETED SUCCESSFULLY!"
echo "Manifest: ${MANIFEST_FILE}"
echo "=============================================================================="

