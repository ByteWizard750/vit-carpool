# AWS Phase 1 Networking Provisioning & Execution Report
**Project:** VIT Chennai Carpool  
**Target AWS Account:** `575936991768`  
**Target Region:** `ap-southeast-2` (Sydney)  
**Execution Identity:** `arn:aws:sts::575936991768:assumed-role/VITCarpoolDeployerRole/phase1-provision-1794311354`  
**Execution Timestamp:** 2026-11-10T11:49:13Z  
**Execution ID:** `phase1-20261110114916-31338`  
**Current Status:** `STOPPED_AT_GATE2_STEP3` (Partial Manifest Captured, Zero Paid Resources)

---

## 1. Executive Summary

In accordance with explicit authorization for **Phase 1 Gate 2 (Networking Infrastructure Provisioning ONLY)**, provisioning was initiated via `scripts/provision-phase1.sh` under `VITCarpoolDeployerRole`.

The script successfully executed Pre-flight checks, verified account `575936991768` and region `ap-southeast-2`, validated Sydney regional STS role assumption, confirmed protection of the default VPC (`vpc-04f64d48b62090537`), and created the custom VPC and Internet Gateway with mandatory tagging and DNS hostnames/support enabled.

At **Step 3 (Public Subnet Creation)**, execution was halted by an AWS IAM `UnauthorizedOperation` error on `ec2:CreateSubnet`. The audited partial manifest trap activated immediately, serializing the state to `.phase1-manifest.json` with status `FAILED_INCOMPLETE` without leaving orphaned untracked infrastructure.

In strict compliance with the directive:
> *"If any check fails or the policy differs unexpectedly, STOP and report the discrepancy. Do not improvise."*

All execution halted immediately. No compute instances, databases, or billable infrastructure were created.

---

## 2. Resource Inventory & Manifest State

The active state is recorded in `.phase1-manifest.json` locally and in CloudShell:

```json
{
  "execution_id": "phase1-20261110114916-31338",
  "status": "FAILED_INCOMPLETE",
  "created_at": "2026-11-10T11:49:21Z",
  "region": "ap-southeast-2",
  "account": "575936991768",
  "vpc": {
    "id": "vpc-064578b7e6efa8f6c"
  },
  "internet_gateway": {
    "id": "igw-0d4f19a606e2da83f"
  },
  "subnets": {
    "public_1a": "",
    "private_db_1a": "",
    "private_db_1b": ""
  },
  "route_tables": {
    "public_rt": "",
    "private_rt": "",
    "associations": [
      "",
      "",
      ""
    ]
  },
  "vpc_endpoints": {
    "s3_gateway": ""
  },
  "db_subnet_group": {
    "name": ""
  },
  "security_groups": {
    "ec2_sg": "",
    "rds_sg": ""
  }
}
```

### Created Resources (Live Verified in AWS Sydney)

| Resource | Resource ID | State | Verified Attributes | Tags |
| :--- | :--- | :--- | :--- | :--- |
| **Custom VPC** | `vpc-064578b7e6efa8f6c` | `available` | CIDR: `10.0.0.0/16`<br>DNS Support: `true`<br>DNS Hostnames: `true` | `Project=vit-carpool`<br>`Name=vit-carpool-vpc`<br>`Environment=production`<br>`ManagedBy=automation`<br>`Type=network`<br>`BootstrapExecutionId=phase1-20261110114916-31338` |
| **Internet Gateway** | `igw-0d4f19a606e2da83f` | `available` | Attached to `vpc-064578b7e6efa8f6c` | `Project=vit-carpool`<br>`Name=vit-carpool-igw`<br>`Environment=production`<br>`ManagedBy=automation`<br>`Type=network`<br>`BootstrapExecutionId=phase1-20261110114916-31338` |

### Uncreated Resources (Safely Halted Before Invocation)
- **Public Subnet (`10.0.1.0/24`, `ap-southeast-2a`):** Not created
- **Private DB Subnet 1a (`10.0.10.0/24`, `ap-southeast-2a`):** Not created
- **Private DB Subnet 1b (`10.0.11.0/24`, `ap-southeast-2b`):** Not created
- **Public Route Table:** Not created
- **Private Route Table:** Not created
- **S3 Gateway VPC Endpoint:** Not created
- **RDS DB Subnet Group:** Not created
- **EC2 Security Group (`vit-carpool-ec2-sg`):** Not created
- **RDS Security Group (`vit-carpool-rds-sg`):** Not created

---

## 3. Strict Safety & Financial Invariants

An independent control-plane audit was executed immediately following the halt:

1. **Default VPC Protection:**
   - Default VPC `vpc-04f64d48b62090537` and its default subnets, route tables, and security groups remain 100% untouched.
2. **Zero Paid Resources Verified:**
   - **EC2 Instances:** `0`
   - **RDS DB Instances:** `0`
   - **NAT Gateways:** `0`
   - **Elastic IPs:** `0`
   - **VPC Interface Endpoints:** `0`
3. **Current Financial Liability:**
   - Custom VPCs and attached Internet Gateways carry **\$0.00 / month** AWS charge.
   - Total current hourly run rate: **\$0.000 / hr** (₹0.00).

---

## 4. Root Cause Analysis: The Parent-VPC IAM Authorization Boundary

### The Error
```
aws: [ERROR]: An error occurred (UnauthorizedOperation) when calling the CreateSubnet operation:
You are not authorized to perform this operation. User: arn:aws:sts::575936991768:assumed-role/VITCarpoolDeployerRole/phase1-provision-1794311354 is not authorized to perform: ec2:CreateSubnet on resource: arn:aws:ec2:ap-southeast-2:575936991768:vpc/vpc-064578b7e6efa8f6c because no identity-based policy allows the ec2:CreateSubnet action.
```

### Empirical Decoded STS Authorization Message
The STS authorization message was extracted and decoded via `aws sts decode-authorization-message`:
```json
{
  "allowed": false,
  "explicitDeny": false,
  "context": {
    "actionContext": {
      "actionContextEntries": [
        {"key": "aws:ARN", "values": {"items": [{"value": "arn:aws:ec2:ap-southeast-2:575936991768:vpc/vpc-064578b7e6efa8f6c"}]}},
        {"key": "aws:ResourceTag/Project", "values": {"items": [{"value": "vit-carpool"}]}},
        {"key": "ec2:Region", "values": {"items": [{"value": "ap-southeast-2"}]}}
      ]
    }
  }
}
```

### Explanation of the Mechanism
In AWS EC2, creating resources *inside* a VPC requires IAM authorization on **two distinct resource types**:
1. **The child resource being created** (`arn:aws:ec2:ap-southeast-2:575936991768:subnet/*`):
   - Tags are passed in the API call. IAM evaluates `aws:RequestTag/Project = vit-carpool`.
   - Statement `VPCNetworkingCreationTaggedOnly` matched this check successfully.
2. **The parent VPC resource** (`arn:aws:ec2:ap-southeast-2:575936991768:vpc/vpc-064578b7e6efa8f6c`):
   - The VPC already exists! It has no tags in the request (`aws:RequestTag` is null). It has **`aws:ResourceTag/Project = vit-carpool`**.
   - Statement `VPCNetworkingCreationTaggedOnly` failed on the VPC because it enforced `aws:RequestTag/Project = vit-carpool`.
   - Statement `VPCNetworkingManagementTaggedOnly` (which checks `aws:ResourceTag/Project`) did not include `ec2:CreateSubnet` (or the equivalent VPC-parent checks for route tables, endpoints, and security groups).

The exact same parent-VPC check applies to:
- `ec2:CreateSubnet` (requires `aws:ResourceTag/Project` on `vpc/*`)
- `ec2:CreateRouteTable` (requires `aws:ResourceTag/Project` on `vpc/*`)
- `ec2:CreateVpcEndpoint` (requires `aws:ResourceTag/Project` on `vpc/*`)
- `ec2:CreateSecurityGroup` (requires `aws:ResourceTag/Project` on `vpc/*`)

---

## 5. Decision Gate & Next Actions

Two clear, safe options are available:

### Option A: Clean Rollback to Baseline (0 Resources)
Execute the audited rollback script:
```bash
bash scripts/cleanup-phase1.sh
```
- Safely detaches and deletes `igw-0d4f19a606e2da83f`.
- Deletes `vpc-064578b7e6efa8f6c`.
- Archives `.phase1-manifest.json`.
- Restores the account to the exact pre-Gate 2 state.

### Option B: Policy Remediation & Provisioning Completion
Add the following strictly scoped least-privilege statement to `VITCarpoolDeployerPolicy`:
```json
{
  "Sid": "VPCNetworkingCreateInsideTaggedVPC",
  "Effect": "Allow",
  "Action": [
    "ec2:CreateSubnet",
    "ec2:CreateRouteTable",
    "ec2:CreateVpcEndpoint",
    "ec2:CreateSecurityGroup"
  ],
  "Resource": "arn:aws:ec2:ap-southeast-2:575936991768:vpc/*",
  "Condition": {
    "StringEquals": {
      "aws:ResourceTag/Project": "vit-carpool"
    }
  }
}
```
*Key Security Guarantee:* This statement strictly permits creating resources ONLY within VPCs bearing `aws:ResourceTag/Project = vit-carpool`. It is impossible to create subnets or resources inside the default VPC. On the child resources themselves, Statement 1 continues to strictly enforce all 6 mandatory tags.

Following the policy update, `scripts/provision-phase1.sh` can be executed to completion.

---

**Execution is currently STOPPED.** Awaiting user instruction on Option A or Option B.

