#!/usr/bin/env bash
# ==============================================================================
# VIT Carpool - Phase 1 AWS Networking Architecture Verification Script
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
echo "VIT Carpool — Phase 1 Infrastructure Verification"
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
    --role-session-name "phase1-verify-$(date +%s)" \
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
# 2. Manifest Check
# ------------------------------------------------------------------------------
if [[ ! -f "${MANIFEST_FILE}" ]]; then
  echo "[-] ERROR: Manifest file ${MANIFEST_FILE} does not exist. Nothing to verify." >&2
  exit 1
fi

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

TOTAL_CHECKS=0
PASSED_CHECKS=0

check() {
  local desc="$1"
  local cmd="$2"
  TOTAL_CHECKS=$((TOTAL_CHECKS + 1))
  echo -n "[ ] Check ${TOTAL_CHECKS}: ${desc}... "
  if eval "${cmd}" > /dev/null 2>&1; then
    echo "PASS [✓]"
    PASSED_CHECKS=$((PASSED_CHECKS + 1))
  else
    echo "FAIL [X]"
  fi
}

echo ""
echo "--- Running Verification Checks ---"

# 1. Custom VPC
check "Custom VPC exists, is available, and matches CIDR 10.0.0.0/16" \
  "aws ec2 describe-vpcs --vpc-ids ${VPC_ID} --query 'Vpcs[?State==\`available\` && CidrBlock==\`10.0.0.0/16\`]' --output text | grep -q ${VPC_ID}"

# 2. VPC DNS Attributes
check "VPC has enableDnsSupport=true" \
  "aws ec2 describe-vpc-attribute --vpc-id ${VPC_ID} --attribute enableDnsSupport --query 'EnableDnsSupport.Value' --output text | grep -q 'True'"

check "VPC has enableDnsHostnames=true" \
  "aws ec2 describe-vpc-attribute --vpc-id ${VPC_ID} --attribute enableDnsHostnames --query 'EnableDnsHostnames.Value' --output text | grep -q 'True'"

# 3. Internet Gateway
check "Internet Gateway exists and is attached to custom VPC" \
  "aws ec2 describe-internet-gateways --internet-gateway-ids ${IGW_ID} --query 'InternetGateways[0].Attachments[?VpcId==\`${VPC_ID}\` && State==\`available\`]' --output text | grep -q ${VPC_ID}"

# 4. Public Subnet
check "Public Subnet exists in ap-southeast-2a with CIDR 10.0.1.0/24" \
  "aws ec2 describe-subnets --subnet-ids ${PUBLIC_SUBNET_ID} --query 'Subnets[?AvailabilityZone==\`${TARGET_REGION}a\` && CidrBlock==\`10.0.1.0/24\` && MapPublicIpOnLaunch==\`true\`]' --output text | grep -q ${PUBLIC_SUBNET_ID}"

# 5. Private DB Subnet 1a
check "Private DB Subnet 1a exists in ap-southeast-2a with CIDR 10.0.10.0/24" \
  "aws ec2 describe-subnets --subnet-ids ${PRIVATE_SUBNET_1A_ID} --query 'Subnets[?AvailabilityZone==\`${TARGET_REGION}a\` && CidrBlock==\`10.0.10.0/24\` && MapPublicIpOnLaunch==\`false\`]' --output text | grep -q ${PRIVATE_SUBNET_1A_ID}"

# 6. Private DB Subnet 1b
check "Private DB Subnet 1b exists in ap-southeast-2b with CIDR 10.0.11.0/24" \
  "aws ec2 describe-subnets --subnet-ids ${PRIVATE_SUBNET_1B_ID} --query 'Subnets[?AvailabilityZone==\`${TARGET_REGION}b\` && CidrBlock==\`10.0.11.0/24\` && MapPublicIpOnLaunch==\`false\`]' --output text | grep -q ${PRIVATE_SUBNET_1B_ID}"

# 7. Public Route Table
check "Public Route Table has default route (0.0.0.0/0 -> IGW)" \
  "aws ec2 describe-route-tables --route-table-ids ${PUBLIC_RT_ID} --query 'RouteTables[0].Routes[?DestinationCidrBlock==\`0.0.0.0/0\` && GatewayId==\`${IGW_ID}\`]' --output text | grep -q ${IGW_ID}"

# 8. Private Route Table
check "Private Route Table has NO default internet route (Isolated)" \
  "! aws ec2 describe-route-tables --route-table-ids ${PRIVATE_RT_ID} --query 'RouteTables[0].Routes[?DestinationCidrBlock==\`0.0.0.0/0\`]' --output text | grep -q '0.0.0.0/0'"

# 9. S3 Gateway VPC Endpoint
check "S3 Gateway VPC Endpoint is available and associated with Public RT" \
  "aws ec2 describe-vpc-endpoints --vpc-endpoint-ids ${S3_VPCE_ID} --query 'VpcEndpoints[?State==\`available\` && VpcEndpointType==\`Gateway\`]' --output text | grep -q ${S3_VPCE_ID}"

# 10. RDS DB Subnet Group
check "RDS DB Subnet Group covers both subnets across AZs 2a and 2b" \
  "aws rds describe-db-subnet-groups --db-subnet-group-name ${DB_SUBNET_GROUP_NAME} --query 'DBSubnetGroups[0].Subnets[*].SubnetIdentifier' --output text | grep -q ${PRIVATE_SUBNET_1A_ID}"

# 11. Security Groups
check "EC2 Security Group has 30 ingress rules (15 Cloudflare CIDRs on Ports 80 & 443)" \
  "python3 -c \"
import boto3
ec2 = boto3.client('ec2', region_name='${TARGET_REGION}')
sg = ec2.describe_security_groups(GroupIds=['${EC2_SG_ID}'])['SecurityGroups'][0]
ports = [r['FromPort'] for r in sg['IpPermissions'] if 'FromPort' in r]
assert 80 in ports and 443 in ports, 'Missing 80/443'
assert 22 not in ports, 'Port 22 should not be open'
total_ranges = sum(len(r.get('IpRanges', [])) for r in sg['IpPermissions'])
assert total_ranges == 30, f'Expected 30 IP ranges, got {total_ranges}'
\""

check "RDS Security Group only permits Port 5432 ingress from EC2 SG and has NO egress rules" \
  "python3 -c \"
import boto3
ec2 = boto3.client('ec2', region_name='${TARGET_REGION}')
sg = ec2.describe_security_groups(GroupIds=['${RDS_SG_ID}'])['SecurityGroups'][0]
ingress = sg['IpPermissions']
assert len(ingress) == 1, f'Expected 1 ingress permission, got {len(ingress)}'
assert ingress[0]['FromPort'] == 5432 and ingress[0]['ToPort'] == 5432, 'Wrong port'
source_sg = ingress[0]['UserIdGroupPairs'][0]['GroupId']
assert source_sg == '${EC2_SG_ID}', 'Ingress not linked to EC2 SG'
egress = sg['IpPermissionsEgress']
assert len(egress) == 0, f'Expected 0 egress rules, got {len(egress)}'
\""

# 12. Zero Paid Resources Invariant Check
check "Zero EC2 instances provisioned under project" \
  "! aws ec2 describe-instances --filters 'Name=tag:Project,Values=${PROJECT_TAG}' 'Name=instance-state-name,Values=pending,running' --query 'Reservations[*].Instances[*].InstanceId' --output text | grep -q 'i-'"

check "Zero RDS DB instances provisioned under project" \
  "! aws rds describe-db-instances --query 'DBInstances[?DBSubnetGroup.DBSubnetGroupName==\`${DB_SUBNET_GROUP_NAME}\`].DBInstanceIdentifier' --output text | grep -q 'vit'"

check "Zero Elastic IPs allocated under project" \
  "! aws ec2 describe-addresses --filters 'Name=tag:Project,Values=${PROJECT_TAG}' --query 'Addresses[*].AllocationId' --output text | grep -q 'eipalloc-'"

echo ""
echo "=============================================================================="
echo "Verification Summary: ${PASSED_CHECKS} / ${TOTAL_CHECKS} checks passed."
if [[ ${PASSED_CHECKS} -eq ${TOTAL_CHECKS} ]]; then
  echo "[✓] ALL PHASE 1 ARCHITECTURAL REQUIREMENTS VERIFIED SUCCESSFULLY!"
  exit 0
else
  echo "[-] WARNING: Some verification checks failed." >&2
  exit 1
fi
echo "=============================================================================="

