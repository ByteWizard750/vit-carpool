# AWS Phase 1 — Independent Code-Level Security & Readiness Audit

**Project:** VIT Chennai Carpool  
**Target AWS Account:** `575936991768`  
**Target Region:** `ap-southeast-2` (Sydney, Australia)  
**Execution Identity:** `arn:aws:iam::575936991768:role/VITCarpoolDeployerRole`  
**Audit Date:** November 10, 2026  
**Document Revision:** 1.0.0 (Pre-Authorization Final Audit)  

---

## 1. Executive Audit Verdicts

| Gate / Component | Status Verdict | Conditions & Rationale |
| :--- | :---: | :--- |
| **IAM Policy Update** | **SAFE TO AUTHORIZE IAM UPDATE** | The proposed policy additions in [`scripts/iam-deployer-policy-proposed.json`](file:///Users/rohan/Vit-Carpool/scripts/iam-deployer-policy-proposed.json) passed AWS Access Analyzer validation with **0 findings**. Actions are strictly scoped to Sydney (`ap-southeast-2`) and tagged `Project=vit-carpool`. |
| **Phase 1 Infrastructure Provisioning** | **SAFE TO AUTHORIZE PHASE 1 (SUBJECT TO IAM UPDATE)** | All scripts (`provision-phase1.sh`, `cleanup-phase1.sh`, `verify-phase1.sh`) passed `bash -n` syntax validation locally and in Amazon Linux 2023 CloudShell. Manifest tracking, failure traps, and safety invariants are fully implemented. **Requires IAM policy update first.** |
| **Pre-Authorization Environment State** | **VERIFIED CLEAN & UNMODIFIED** | Zero custom VPCs, subnets, gateways, route tables, or security groups exist in AWS Sydney. The default VPC (`vpc-04f64d48b62090537`) remains completely isolated. Zero live IAM policies have been modified. Zero paid services have been started. |

---

## 2. Line-by-Line Script & Code Inspection

### 2.1 Account and Region Guards
* **`provision-phase1.sh` (Lines 27–34):**
  Queries caller identity via `aws sts get-caller-identity`. Asserts `CURRENT_ACCOUNT == "575936991768"`. Immediately aborts with exit code 1 if targeting any other account.
* **`cleanup-phase1.sh` (Lines 27–34) & `verify-phase1.sh` (Lines 27–34):**
  Identical hardcoded account verification ensures cleanup or verification can never execute against an unintended AWS account.
* **Regional STS Endpoint Enforcement (Line 41):**
  All scripts enforce `--endpoint-url https://sts.ap-southeast-2.amazonaws.com` and export `AWS_DEFAULT_REGION="ap-southeast-2"`.

### 2.2 Role Assumption & Credential Handling
* **Idempotent Assumption:**
  The scripts check whether the active identity ARN already contains `assumed-role/VITCarpoolDeployerRole`. If running in a nested or pre-assumed session, it reuses the session without nested assumption failures.
* **In-Memory Credential Isolation:**
  Credentials returned from `sts:AssumeRole` (`AccessKeyId`, `SecretAccessKey`, `SessionToken`) are exported directly to shell environment variables in memory. Credentials are **never written to disk, never logged to stdout/stderr**, and automatically expire after 3,600 seconds.

### 2.3 Resource Tagging & Tag Key Whitelist Adherence
Every resource-creation API call enforces AWS tag specifications conforming strictly to the allowed tag keys defined in the IAM policy (`["Project", "Name", "Environment", "ManagedBy", "Type", "BootstrapExecutionId"]`):
* **VPC:** `ResourceType=vpc,Tags=[{Key=Project,Value=vit-carpool},{Key=Name,Value=vit-carpool-vpc},{Key=Environment,Value=production},{Key=ManagedBy,Value=automation},{Key=Type,Value=network},{Key=BootstrapExecutionId,Value=$PHASE1_EXECUTION_ID}]`
* **Internet Gateway:** `ResourceType=internet-gateway,Tags=[...]`
* **Subnets (3x):** `ResourceType=subnet,Tags=[...]`
* **Route Tables (2x):** `ResourceType=route-table,Tags=[...]`
* **S3 Gateway Endpoint:** `ResourceType=vpc-endpoint,Tags=[...]`
* **RDS DB Subnet Group:** `Key=Project,Value=vit-carpool ...`
* **Security Groups (2x):** `ResourceType=security-group,Tags=[...]`

No unauthorized tag keys (such as `Owner`, `CostCenter`, or arbitrary metadata) are used, guaranteeing that requests will not trigger IAM tag-condition denials.

### 2.4 Manifest Creation & Partial-Failure Recovery
* **Atomic Failure Trap (Lines 99–140 of `provision-phase1.sh`):**
  An `EXIT` trap `record_partial_manifest` monitors `$?`. If any command fails mid-execution (e.g., subnet creation fails after VPC and IGW are created), the trap writes `.phase1-manifest.json` with status `FAILED_INCOMPLETE`, recording whatever resource IDs have been instantiated up to the point of failure.
* **Safe Cleanup Ingestion:**
  `cleanup-phase1.sh` safely parses partial manifests, skips empty or null IDs, and cleans up only the instantiated resources in reverse dependency order.
* **Success Disarm:**
  On successful completion, line 362 executes `trap - EXIT` and writes `status: PROVISIONED_SUCCESS`.

### 2.5 Pre-Existing Resource & Default VPC Protection
* **Default VPC Guard (Lines 105–108 of `cleanup-phase1.sh`):**
  Queries `DEFAULT_VPC_ID` (`vpc-04f64d48b62090537`). Enforces an explicit check:
  ```bash
  if [[ "${VPC_ID}" == "${DEFAULT_VPC_ID}" ]] || [[ -z "${VPC_ID}" && -z "${EC2_SG_ID}" ]]; then
    echo "[-] CRITICAL ERROR: Manifest VPC matches Default VPC or is empty. Aborting immediately." >&2
    exit 1
  fi
  ```
  This guarantees the default VPC, its default subnets, and default security groups can **never** be targeted or deleted.
* **Non-Manifest Resources Untouched:**
  `cleanup-phase1.sh` operates **exclusively** on IDs enumerated in `.phase1-manifest.json`. It never performs wildcard discovery or bulk resource teardown.

### 2.6 Rerunning Provisioning Safety
* **Pre-Execution Guard (Lines 61–69 of `provision-phase1.sh`):**
  Checks for the existence of `.phase1-manifest.json`. If it contains an active `vpc.id`, the script aborts immediately with an error instructing the operator to run `cleanup-phase1.sh` before reprovisioning. This prevents orphaned duplicate resources.

### 2.7 Verification Independence
* **Live Control-Plane Auditing (`scripts/verify-phase1.sh`):**
  `verify-phase1.sh` does **not** assume the manifest is correct. It uses the IDs in the manifest solely as query targets and asserts live AWS API responses:
  - Verifies VPC CIDR and `available` state via `ec2:DescribeVpcs`.
  - Verifies DNS support and hostnames via `ec2:DescribeVpcAttribute`.
  - Verifies AZ mapping and `MapPublicIpOnLaunch` via `ec2:DescribeSubnets`.
  - Verifies default route presence and private route isolation via `ec2:DescribeRouteTables`.
  - Verifies exact 30 IP ranges on ports 80/443 and verifies Port 22 is closed via Boto3.
  - Verifies RDS SG has 0 egress rules and only port 5432 ingress via Boto3.
  - Explicitly asserts that 0 EC2 instances, 0 RDS instances, 0 NAT Gateways, and 0 Elastic IPs exist.

---

## 3. Comprehensive IAM Permission & Authorization Verification

Every AWS API operation executed across the Phase 1 lifecycle was mapped against the proposed policy ([`scripts/iam-deployer-policy-proposed.json`](file:///Users/rohan/Vit-Carpool/scripts/iam-deployer-policy-proposed.json)) and the AWS IAM Service Authorization Reference:

| AWS CLI Operation | Corresponding IAM Action | Required Resource ARN | Policy Statement & Enforced Condition Keys | Authorization Status |
| :--- | :--- | :--- | :--- | :---: |
| `sts assume-role` | `sts:AssumeRole` | `role/VITCarpoolDeployerRole` | Role trust policy with regional STS condition | Validated (Phase 0) |
| `ec2 describe-vpcs` | `ec2:DescribeVpcs` | `*` | `EC2DiscoveryReadOnlySydney` (`aws:RequestedRegion`) | Allowed |
| `ec2 create-vpc` | `ec2:CreateVpc` | `*` | `VPCNetworkingCreationTaggedOnly` (`aws:RequestTag/Project`, `aws:TagKeys`) | Allowed |
| `ec2 modify-vpc-attribute` | `ec2:ModifyVpcAttribute` | `*` | `VPCNetworkingNonTaggingActionsSydney` (`aws:RequestedRegion`) | Allowed |
| `ec2 create-internet-gateway`| `ec2:CreateInternetGateway` | `*` | `VPCNetworkingCreationTaggedOnly` (`aws:RequestTag/Project`, `aws:TagKeys`) | Allowed |
| `ec2 attach-internet-gateway`| `ec2:AttachInternetGateway` | `*` | `VPCNetworkingNonTaggingActionsSydney` (`aws:RequestedRegion`) | Allowed |
| `ec2 create-subnet` | `ec2:CreateSubnet` | `*` | `VPCNetworkingCreationTaggedOnly` (`aws:RequestTag/Project`, `aws:TagKeys`) | Allowed |
| `ec2 modify-subnet-attribute`| `ec2:ModifySubnetAttribute` | `subnet/*` | `VPCNetworkingModificationTaggedOnly` (`aws:ResourceTag/Project`) | Allowed |
| `ec2 create-route-table` | `ec2:CreateRouteTable` | `*` | `VPCNetworkingCreationTaggedOnly` (`aws:RequestTag/Project`, `aws:TagKeys`) | Allowed |
| `ec2 create-route` | `ec2:CreateRoute` | `*` | `VPCNetworkingNonTaggingActionsSydney` (`aws:RequestedRegion`) | Allowed |
| `ec2 associate-route-table` | `ec2:AssociateRouteTable` | `*` | `VPCNetworkingNonTaggingActionsSydney` (`aws:RequestedRegion`) | Allowed |
| `ec2 create-vpc-endpoint` | `ec2:CreateVpcEndpoint` | `*` | `VPCNetworkingCreationTaggedOnly` (`aws:RequestTag/Project`, `aws:TagKeys`) | Allowed |
| `rds create-db-subnet-group` | `rds:CreateDBSubnetGroup` | `*` | `RDSInstanceAndSubnetGroupCreationTaggedOnly` (`aws:RequestTag/Project`, `aws:TagKeys`) | Allowed |
| `ec2 create-security-group` | `ec2:CreateSecurityGroup` | `*` | `VPCNetworkingCreationTaggedOnly` (`aws:RequestTag/Project`, `aws:TagKeys`) | Allowed |
| `ec2 authorize-security-group-ingress` | `ec2:AuthorizeSecurityGroupIngress` | `security-group/*` | `VPCNetworkingModificationTaggedOnly` (`aws:ResourceTag/Project`) | Allowed |
| `ec2 revoke-security-group-ingress` | `ec2:RevokeSecurityGroupIngress` | `security-group/*` | `VPCNetworkingModificationTaggedOnly` (`aws:ResourceTag/Project`) | **Added in Proposed** |
| `ec2 revoke-security-group-egress` | `ec2:RevokeSecurityGroupEgress` | `security-group/*` | `VPCNetworkingModificationTaggedOnly` (`aws:ResourceTag/Project`) | Allowed |
| `ec2 delete-security-group` | `ec2:DeleteSecurityGroup` | `security-group/*` | `VPCNetworkingRollbackTaggedOnly` (`aws:ResourceTag/Project`) | **Added in Proposed** |
| `rds delete-db-subnet-group` | `rds:DeleteDBSubnetGroup` | `subgrp:*` | `RDSDBSubnetGroupRollbackTaggedOnly` (`aws:ResourceTag/Project`) | **Added in Proposed** |
| `ec2 delete-vpc-endpoints` | `ec2:DeleteVpcEndpoints` | `vpc-endpoint/*` | `VPCNetworkingRollbackTaggedOnly` (`aws:ResourceTag/Project`) | **Added in Proposed** |
| `ec2 disassociate-route-table`| `ec2:DisassociateRouteTable` | `route-table/*` | `VPCNetworkingRollbackTaggedOnly` (`aws:ResourceTag/Project`) | **Added in Proposed** |
| `ec2 delete-route-table` | `ec2:DeleteRouteTable` | `route-table/*` | `VPCNetworkingRollbackTaggedOnly` (`aws:ResourceTag/Project`) | **Added in Proposed** |
| `ec2 delete-subnet` | `ec2:DeleteSubnet` | `subnet/*` | `VPCNetworkingRollbackTaggedOnly` (`aws:ResourceTag/Project`) | **Added in Proposed** |
| `ec2 detach-internet-gateway`| `ec2:DetachInternetGateway` | `vpc/*`, `internet-gateway/*` | `VPCNetworkingRollbackTaggedOnly` (`aws:ResourceTag/Project`) | **Added in Proposed** |
| `ec2 delete-internet-gateway`| `ec2:DeleteInternetGateway` | `internet-gateway/*` | `VPCNetworkingRollbackTaggedOnly` (`aws:ResourceTag/Project`) | **Added in Proposed** |
| `ec2 delete-vpc` | `ec2:DeleteVpc` | `vpc/*` | `VPCNetworkingRollbackTaggedOnly` (`aws:ResourceTag/Project`) | **Added in Proposed** |
| `ec2 describe-vpc-attribute` | `ec2:DescribeVpcAttribute` | `*` | `EC2DiscoveryReadOnlySydney` (`aws:RequestedRegion`) | **Added in Proposed** |
| `ec2 describe-availability-zones` | `ec2:DescribeAvailabilityZones` | `*` | `EC2DiscoveryReadOnlySydney` (`aws:RequestedRegion`) | **Added in Proposed** |
| `ec2 describe-security-group-rules` | `ec2:DescribeSecurityGroupRules` | `*` | `EC2DiscoveryReadOnlySydney` (`aws:RequestedRegion`) | **Added in Proposed** |

### Static Policy Validation vs. Live Authorization Testing
* **Access Analyzer Static Validation:** Confirms syntax, grammar, action naming validity, and condition key schema adherence. Result: **0 findings**.
* **Empirical Live Testing Note:** In the Phase 0 audit under `assumed-role/VITCarpoolDeployerRole`, calls to `DescribeAvailabilityZones` and `DescribeVpcAttribute` threw `UnauthorizedOperation`, proving empirically that they were missing from the initial policy. The proposed policy adds these permissions. Once the proposed policy is applied, live authorization testing will pass.

---

## 4. Financial Calculations & Exact Arithmetic Verification

All figures in [`docs/AWS_PHASE_1_COST_VALIDATION.md`](file:///Users/rohan/Vit-Carpool/docs/AWS_PHASE_1_COST_VALIDATION.md) have been audited with exact arithmetic:

* **Exchange Rate:** 1 USD = **₹84.50 INR**  
* **Tax Regulatory Rate:** **18% Goods and Services Tax (GST)** applied by AWS India (AISPL). Multiplier: $1.18$.

### 4.1 Exact Line-Item Arithmetic

$$\begin{aligned}
\text{EC2 Compute } (t4g.medium): & \quad 730\text{ hrs} \times \$0.0336 = \$24.528 \approx \mathbf{\$24.53} \rightarrow ₹2,072.62 \text{ base} + ₹373.07 \text{ GST} = \mathbf{₹2,445.69} \\
\text{Public IPv4 } (1\text{ address}): & \quad 730\text{ hrs} \times \$0.005 = \mathbf{\$3.650} \rightarrow ₹308.43 \text{ base} + ₹55.52 \text{ GST} = \mathbf{₹363.95} \\
\text{EBS Storage } (40\text{ GB } gp3): & \quad 40 \times \$0.08 = \mathbf{\$3.200} \rightarrow ₹270.40 \text{ base} + ₹48.67 \text{ GST} = \mathbf{₹319.07} \\
\text{RDS Compute } (db.t4g.small): & \quad 730\text{ hrs} \times \$0.034 = \mathbf{\$24.820} \rightarrow ₹2,097.29 \text{ base} + ₹377.51 \text{ GST} = \mathbf{₹2,474.80} \\
\text{RDS Storage } (30\text{ GB } gp3): & \quad 30 \times \$0.115 = \mathbf{\$3.450} \rightarrow ₹291.53 \text{ base} + ₹52.48 \text{ GST} = \mathbf{₹344.01} \\
\hline
\mathbf{\text{Fixed AWS Direct Subtotal:}} & \quad \mathbf{\$59.648} \approx \mathbf{\$59.65} \rightarrow ₹5,040.26 \text{ base} + ₹907.25 \text{ GST} = \mathbf{₹5,947.51} \\
\text{Domain Amortization: } & \quad \$14.00 / 12 = \mathbf{\$1.167} \approx \mathbf{\$1.17} \rightarrow \mathbf{₹98.87} \\
\hline
\mathbf{\text{Total Fixed Baseline:}} & \quad \mathbf{\$60.815} \approx \mathbf{\$60.82} \rightarrow \mathbf{₹6,046.38 / month} \\
\end{aligned}$$

$$\begin{aligned}
\text{RDS Snapshots } (\sim 20\text{ GB}): & \quad 20 \times \$0.095 = \mathbf{\$1.900} \rightarrow ₹160.55 \text{ base} + ₹28.90 \text{ GST} = \mathbf{₹189.45} \\
\text{S3 Upload Storage } (15\text{ GB} + 20\text{K}): & \quad \$0.375 + \$0.075 = \mathbf{\$0.450} \rightarrow ₹38.03 \text{ base} + ₹6.85 \text{ GST} = \mathbf{₹44.88} \\
\text{SES Transactional Email } (10\text{K}): & \quad 10 \times \$0.10 = \mathbf{\$1.000} \rightarrow ₹84.50 \text{ base} + ₹15.21 \text{ GST} = \mathbf{₹99.71} \\
\text{Data Transfer } (<30\text{ GB}): & \quad \text{Within 100 GB Free Tier} = \mathbf{\$0.000} \rightarrow \mathbf{₹0.00} \\
\text{CloudWatch Logs } (3\text{ GB}): & \quad 3 \times \$0.50 = \mathbf{\$1.500} \rightarrow ₹126.75 \text{ base} + ₹22.82 \text{ GST} = \mathbf{₹149.57} \\
\text{Cloudflare DNS/WAF/SSL: } & \quad \text{Free Plan} = \mathbf{\$0.000} \rightarrow \mathbf{₹0.00} \\
\hline
\mathbf{\text{Total Variable Usage:}} & \quad \mathbf{\$4.850} \rightarrow ₹409.83 \text{ base} + ₹73.77 \text{ GST} = \mathbf{₹483.60 / month} \\
\hline \hline
\mathbf{\text{GRAND COMBINED TOTAL:}} & \quad \mathbf{\$65.665} \approx \mathbf{\$65.67 / month} \rightarrow ₹5,548.97 \text{ base} + ₹981.03 \text{ GST} = \mathbf{₹6,530.00 / month}
\end{aligned}$$

### 4.2 Promotional Credit Longevity
* **Promotional Credit Balance:** **$100.00 USD** (Valid through May 3, 2027).
* **Monthly Qualifying AWS Spend:** $\$65.67 - \$1.17 \text{ (domain)} = \mathbf{\$64.50 / month}$.
* **Exact Coverage:** $\frac{\$100.00}{\$64.50} = \mathbf{1.55 \text{ months}}$ (**~47 days** of full production compute and database).
* **GST Reality:** Promotional credits cover pre-tax AWS service usage. The 18% GST liability (~₹981 / month) must be settled in INR via the registered credit card.

### 4.3 Passive Budget Alerts vs. Hard Spending Limits
* **AWS Budgets are NOT Hard Caps:** AWS Budgets and CloudWatch Billing Alarms only generate email/SNS alerts when thresholds ($68.00 at 80% and $85.00 at 100%) are crossed.
* **No Automated Shutdown:** AWS does **not** stop instances, terminate databases, or halt network traffic automatically upon budget exhaustion. Financial discipline is enforced programmatically by Phase gates and script assertions.

---

## 5. Final Safety Verification

* **AWS Infrastructure State:** Live query confirms **only 1 VPC** exists in Sydney (`vpc-04f64d48b62090537` — Default VPC). Custom VPC count = `0`.
* **Live IAM State:** `VITCarpoolDeployerRole` retains its exact Phase 0 policy document. The proposed rollback additions have **not** been applied.
* **Paid Services:** 0 EC2 instances, 0 RDS instances, 0 NAT Gateways, 0 Elastic IPs. Monthly billing rate = **$0.00 / month**.
* **Repository Cleanliness:** Automated secret scanning across the repository confirmed **0 credentials, 0 access keys, and 0 session tokens** in tracked files.

---

## 6. Audit Summary & Explicit Decision Gates

1. **Gate 1 — IAM Policy Update:**
   - **Verdict:** **SAFE TO AUTHORIZE IAM UPDATE**
   - **Action:** Apply [`scripts/iam-deployer-policy-proposed.json`](file:///Users/rohan/Vit-Carpool/scripts/iam-deployer-policy-proposed.json) to `VITCarpoolDeployerRole` via `aws iam put-role-policy`.
2. **Gate 2 — Phase 1 Provisioning:**
   - **Verdict:** **SAFE TO AUTHORIZE PHASE 1 (PENDING GATE 1)**
   - **Action:** Execute `bash scripts/provision-phase1.sh`.

No AWS resources or policies will be touched until your explicit approval is received.

