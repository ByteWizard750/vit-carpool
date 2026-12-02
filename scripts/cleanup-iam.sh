#!/usr/bin/env bash
# ==============================================================================
# VIT Carpool - Verified IAM Cleanup Script
# Target: AWS Sydney (ap-southeast-2) | Account: 575936991768
# Explicit ownership verification via manifest and BootstrapExecutionId tag
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXPECTED_ACCOUNT="575936991768"
MANIFEST_FILE="${SCRIPT_DIR}/.iam-bootstrap-manifest.json"

echo "============================================================"
echo " Starting VIT Carpool IAM Cleanup & Rollback"
echo " Date: $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
echo "============================================================"

# Pre-flight 1: Validate active account
ACTIVE_ACCOUNT=$(aws sts get-caller-identity --query 'Account' --output text 2>/dev/null || echo "unauthenticated")
if [ "${ACTIVE_ACCOUNT}" != "${EXPECTED_ACCOUNT}" ]; then
  echo "[-] FATAL ERROR: Expected account ${EXPECTED_ACCOUNT}, but active account is '${ACTIVE_ACCOUNT}'!"
  exit 1
fi

# Pre-flight 2: Validate ownership manifest exists
if [ ! -f "${MANIFEST_FILE}" ]; then
  echo "[-] FATAL ERROR: Manifest file '${MANIFEST_FILE}' not found!"
  echo "    Cannot verify ownership without the execution manifest. Refusing to delete any IAM resources."
  exit 1
fi

MANIFEST_EXEC_ID=$(grep -o '"bootstrapExecutionId": "[^"]*' "${MANIFEST_FILE}" | cut -d'"' -f4)
MANIFEST_ACCOUNT=$(grep -o '"account": "[^"]*' "${MANIFEST_FILE}" | cut -d'"' -f4)

if [ "${MANIFEST_ACCOUNT}" != "${EXPECTED_ACCOUNT}" ]; then
  echo "[-] FATAL ERROR: Manifest account mismatch (${MANIFEST_ACCOUNT} vs ${EXPECTED_ACCOUNT})!"
  exit 1
fi

if [ -z "${MANIFEST_EXEC_ID}" ]; then
  echo "[-] FATAL ERROR: Manifest does not contain a valid bootstrapExecutionId!"
  exit 1
fi

echo "[✓] Verified Ownership Manifest for Execution ID: ${MANIFEST_EXEC_ID}"

# Helper function: Verify resource tag matches manifest execution ID
verify_role_ownership() {
  local role_name="$1"
  if aws iam get-role --role-name "${role_name}" >/dev/null 2>&1; then
    local live_exec_id
    live_exec_id=$(aws iam list-role-tags --role-name "${role_name}" --query 'Tags[?Key==`BootstrapExecutionId`].Value' --output text 2>/dev/null || echo "")
    if [ "${live_exec_id}" != "${MANIFEST_EXEC_ID}" ]; then
      echo "[-] FATAL SAFETY ERROR: Role '${role_name}' has Execution ID '${live_exec_id}', which does NOT match manifest '${MANIFEST_EXEC_ID}'!"
      echo "    Refusing to delete a role not demonstrably created by this execution."
      exit 1
    fi
    echo "[✓] Verified ownership of role '${role_name}'."
  else
    echo "[i] Role '${role_name}' does not exist (already removed or never created)."
  fi
}

verify_profile_ownership() {
  local profile_name="$1"
  if aws iam get-instance-profile --instance-profile-name "${profile_name}" >/dev/null 2>&1; then
    local live_exec_id
    live_exec_id=$(aws iam list-instance-profile-tags --instance-profile-name "${profile_name}" --query 'Tags[?Key==`BootstrapExecutionId`].Value' --output text 2>/dev/null || echo "")
    if [ "${live_exec_id}" != "${MANIFEST_EXEC_ID}" ]; then
      echo "[-] FATAL SAFETY ERROR: Instance profile '${profile_name}' has Execution ID '${live_exec_id}', not matching '${MANIFEST_EXEC_ID}'!"
      exit 1
    fi
    echo "[✓] Verified ownership of instance profile '${profile_name}'."
  else
    echo "[i] Instance profile '${profile_name}' does not exist."
  fi
}

# Verify ownership of all target resources before beginning deletions
verify_profile_ownership "VITCarpoolEC2InstanceProfile"
verify_role_ownership "VITCarpoolEC2RuntimeRole"
verify_role_ownership "VITCarpoolDeployerRole"

# ------------------------------------------------------------------------------
# 1. Clean up Instance Profile
# ------------------------------------------------------------------------------
echo "[+] Step 1: Cleaning up VITCarpoolEC2InstanceProfile..."

if aws iam get-instance-profile --instance-profile-name VITCarpoolEC2InstanceProfile >/dev/null 2>&1; then
  # Remove role from profile if attached
  if aws iam get-instance-profile --instance-profile-name VITCarpoolEC2InstanceProfile --query 'InstanceProfile.Roles[?RoleName==`VITCarpoolEC2RuntimeRole`].RoleName' --output text | grep -q "VITCarpoolEC2RuntimeRole"; then
    echo "    Removing VITCarpoolEC2RuntimeRole from instance profile..."
    aws iam remove-role-from-instance-profile \
      --instance-profile-name VITCarpoolEC2InstanceProfile \
      --role-name VITCarpoolEC2RuntimeRole
  fi

  echo "    Deleting instance profile..."
  aws iam delete-instance-profile \
    --instance-profile-name VITCarpoolEC2InstanceProfile
fi

# ------------------------------------------------------------------------------
# 2. Clean up VITCarpoolEC2RuntimeRole
# ------------------------------------------------------------------------------
echo "[+] Step 2: Cleaning up VITCarpoolEC2RuntimeRole..."

if aws iam get-role --role-name VITCarpoolEC2RuntimeRole >/dev/null 2>&1; then
  # Detach managed policy
  echo "    Detaching AmazonSSMManagedInstanceCore..."
  aws iam detach-role-policy \
    --role-name VITCarpoolEC2RuntimeRole \
    --policy-arn "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"

  # Delete inline policy
  echo "    Deleting inline policy VITCarpoolEC2RuntimePolicy..."
  aws iam delete-role-policy \
    --role-name VITCarpoolEC2RuntimeRole \
    --policy-name VITCarpoolEC2RuntimePolicy

  # Delete role
  echo "    Deleting role VITCarpoolEC2RuntimeRole..."
  aws iam delete-role \
    --role-name VITCarpoolEC2RuntimeRole
fi

# ------------------------------------------------------------------------------
# 3. Clean up VITCarpoolDeployerRole
# ------------------------------------------------------------------------------
echo "[+] Step 3: Cleaning up VITCarpoolDeployerRole..."

if aws iam get-role --role-name VITCarpoolDeployerRole >/dev/null 2>&1; then
  # Delete inline policy
  echo "    Deleting inline policy VITCarpoolDeployerPolicy..."
  aws iam delete-role-policy \
    --role-name VITCarpoolDeployerRole \
    --policy-name VITCarpoolDeployerPolicy

  # Delete role
  echo "    Deleting role VITCarpoolDeployerRole..."
  aws iam delete-role \
    --role-name VITCarpoolDeployerRole
fi

# ------------------------------------------------------------------------------
# 4. Mandatory Post-Cleanup Verification
# ------------------------------------------------------------------------------
echo "[+] Step 4: Verifying complete removal across all resources..."
# Allow brief propagation grace period for IAM read-after-delete eventual consistency
sleep 2
FAILED=0

if aws iam get-instance-profile --instance-profile-name VITCarpoolEC2InstanceProfile >/dev/null 2>&1; then
  echo "[-] VERIFICATION FAILURE: VITCarpoolEC2InstanceProfile still exists!"
  FAILED=1
fi

if aws iam get-role --role-name VITCarpoolEC2RuntimeRole >/dev/null 2>&1; then
  echo "[-] VERIFICATION FAILURE: VITCarpoolEC2RuntimeRole still exists!"
  FAILED=1
fi

if aws iam get-role --role-name VITCarpoolDeployerRole >/dev/null 2>&1; then
  echo "[-] VERIFICATION FAILURE: VITCarpoolDeployerRole still exists!"
  FAILED=1
fi

if [ $FAILED -ne 0 ]; then
  echo "[-] FATAL ERROR: Cleanup failed verification! One or more resources still exist."
  exit 1
fi

# Remove manifest upon verified clean removal
rm -f "${MANIFEST_FILE}"
echo "[✓] Manifest removed."

echo "============================================================"
echo "[✓] CLEANUP COMPLETE & VERIFIED!"
echo "    All resources created by Execution ${MANIFEST_EXEC_ID} have been completely removed."
echo "============================================================"

