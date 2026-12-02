# AWS Phase 1 — Independent Security Review & Architecture Audit

**Project:** VIT Chennai Carpool  
**Target AWS Account:** `575936991768`  
**Target Region:** `ap-southeast-2` (Sydney, Australia)  
**Document Revision:** 1.0.0  
**Audit Date:** November 10, 2026  
**Final Review Verdict:** **APPROVED WITH CONDITIONS (Pre-Execution IAM & Flag Gates Required)**  

---

## 1. Executive Summary & Critical Audit Findings

This independent security review critically audits the proposed Phase 1 Networking & VPC Architecture against AWS service authorization references, official Cloudflare network definitions, real AWS billing realities, and disaster recovery invariants.

### Key Audit Conclusions:
1. **RDS Subnet Group Placement Reality:** A DB Subnet Group does **NOT** guarantee placement in `ap-southeast-2a`. It merely defines allowable subnets. To guarantee that RDS lands in the same AZ as EC2 (`ap-southeast-2a`), the provisioning CLI command **must explicitly specify `--availability-zone ap-southeast-2a`**. Without this flag, RDS may launch in `ap-southeast-2b`, introducing a ~1–2 ms cross-AZ latency penalty and $0.02/GB in inter-AZ data transfer charges.
2. **IAM Rollback Action Validation:** The existing `VITCarpoolDeployerRole` has **zero rollback/deletion permissions** and lacks read permissions for `DescribeAvailabilityZones` and `DescribeVpcAttribute` (confirmed via live test in CloudShell). While most deletion actions (`DeleteVpc`, `DeleteSubnet`, `DeleteSecurityGroup`, `DeleteVpcEndpoints`, `DeleteRouteTable`, `DisassociateRouteTable`) strictly support `aws:ResourceTag/Project: vit-carpool`, `DetachInternetGateway` requires permissions on both `internet-gateway` and `vpc`. Furthermore, deleting a custom route table automatically destroys its routes, making `ec2:DeleteRoute` unnecessary and avoiding non-resource-level wildcard grants.
3. **Cloudflare Edge Ingress & Tunnel Analysis:** The 15 IPv4 CIDR blocks and 7 IPv6 CIDR blocks match official Cloudflare documentation. Because the project does not yet own a custom production domain, a production Cloudflare Tunnel cannot be bound to DNS. Thus, an EC2 origin locked down to Cloudflare's 15 IPv4 CIDRs via hypervisor-level security groups is the correct interim architecture. Cloudflare Tunnel represents the target post-domain architecture.
4. **NAT-Free Outbound Internet Access:** Placing the EC2 instance in `vit-carpool-public-subnet-1a` with a direct route `0.0.0.0/0 -> vit-carpool-igw` satisfies all outbound dependencies (GHCR container pulls, Ubuntu APT updates, Amazon SES SMTP on port 587, and Mapbox routing APIs). It requires a public IPv4 address ($0.005/hr = $3.65/mo), which is deferred to Phase 3. The free S3 Gateway Endpoint (`pl-6ca54005`) correctly routes all S3 image upload/download traffic internally.

---

## 2. RDS Placement & Data Transfer Invariants

### 2.1 DB Subnet Group Mechanics vs Primary Placement
* **The Misconception:** Creating a DB Subnet Group with Subnet A (`ap-southeast-2a`) and Subnet B (`ap-southeast-2b`) will automatically place the database in Subnet A.
* **The Technical Reality:** In Amazon RDS, a DB Subnet Group defines the pool of subnets available to the database engine. For a Single-AZ deployment, RDS automatically selects an AZ from the subnet group unless explicitly instructed.
* **The Guarantee:** To guarantee same-AZ co-location with the application EC2 instance, the Phase 2 provisioning command **MUST** include:
  ```bash
  aws rds create-db-instance \
    --db-instance-identifier vit-carpool-prod-db \
    --availability-zone ap-southeast-2a \
    --db-subnet-group-name vit-carpool-db-subnet-group \
    ...
  ```
* **Post-Creation Verification Gate:** Before any database migration or application launch, the pipeline must verify:
  ```bash
  AZ=$(aws rds describe-db-instances \
    --db-instance-identifier vit-carpool-prod-db \
    --query 'DBInstances[0].AvailabilityZone' --output text)
  if [ "$AZ" != "ap-southeast-2a" ]; then
    echo "[-] ERROR: RDS placed in unexpected AZ: $AZ (Expected: ap-southeast-2a). ABORTING."
    exit 1
  fi
  ```

### 2.2 Cost & Performance Implications of Cross-AZ Drift
If RDS were inadvertently provisioned in `ap-southeast-2b` while EC2 resides in `ap-southeast-2a`:
1. **Network Latency:** Inter-AZ roundtrip latency in Sydney is ~1.2 to 2.0 ms, compared to < 0.3 ms intra-AZ. For complex NestJS Prisma queries executing 5–15 roundtrips per HTTP request, request latency would increase by 10–30 ms.
2. **Data Transfer Charges:** Intra-AZ traffic is **$0.00 / GB**. Inter-AZ traffic incurs **$0.01 / GB in each direction ($0.02 / GB total roundtrip)**. While modest for small databases, high query volumes, bulk reporting, or database dumps would incur recurring cross-AZ data fees.

### 2.3 Single-AZ vs Multi-AZ Cost Comparison
* **Single-AZ (`db.t4g.small`):**  
  - Compute: ~$24.82 / month ($0.034/hr).  
  - Storage (30 GB `gp3`): ~$3.45 / month ($0.115/GB-mo).  
  - Total: **~$28.27 / month (~₹2,389/mo)**.
* **Multi-AZ (`db.t4g.small` with synchronous standby in `ap-southeast-2b`):**  
  - Compute: ~$49.64 / month ($0.068/hr) — exact 2x compute multiplier.  
  - Storage (30 GB `gp3` Multi-AZ): ~$6.90 / month ($0.230/GB-mo).  
  - Synchronous replication traffic between primary and standby: **$0.00** (included by AWS in Multi-AZ instance pricing).  
  - Total: **~$56.54 / month (~₹4,778/mo)**.

---

## 3. IAM Rollback Permissions & Least-Privilege Validation

Every proposed Phase 1 rollback action was analyzed against the *AWS Service Authorization Reference* for Amazon EC2 and Amazon RDS.

### 3.1 Authorization Support Matrix

| Action | Resource Types Supported | `aws:ResourceTag/Project` Supported? | Scope Enforcement & Least Privilege Strategy |
| :--- | :--- | :---: | :--- |
| `ec2:DeleteVpc` | `vpc` | **YES** | Restricted to `arn:aws:ec2:ap-southeast-2:575936991768:vpc/*` with `Project=vit-carpool`. |
| `ec2:DeleteSubnet` | `subnet` | **YES** | Restricted to `arn:aws:ec2:ap-southeast-2:575936991768:subnet/*` with `Project=vit-carpool`. |
| `ec2:DeleteInternetGateway` | `internet-gateway` | **YES** | Restricted to `arn:aws:ec2:ap-southeast-2:575936991768:internet-gateway/*` with `Project=vit-carpool`. |
| `ec2:DetachInternetGateway` | `internet-gateway` AND `vpc` | **YES (On Both)** | Requires both `internet-gateway` and `vpc` ARNs. Condition `Project=vit-carpool` evaluated on both. |
| `ec2:DeleteRouteTable` | `route-table` | **YES** | Restricted to `arn:aws:ec2:ap-southeast-2:575936991768:route-table/*` with `Project=vit-carpool`. |
| `ec2:DisassociateRouteTable` | `route-table` | **YES** | Restricted to `arn:aws:ec2:ap-southeast-2:575936991768:route-table/*` with `Project=vit-carpool`. |
| `ec2:DeleteSecurityGroup` | `security-group` | **YES** | Restricted to `arn:aws:ec2:ap-southeast-2:575936991768:security-group/*` with `Project=vit-carpool`. |
| `ec2:DeleteVpcEndpoints` | `vpc-endpoint` | **YES** | Restricted to `arn:aws:ec2:ap-southeast-2:575936991768:vpc-endpoint/*` with `Project=vit-carpool`. |
| `ec2:RevokeSecurityGroupIngress`| `security-group` | **YES** | Add directly to existing `VPCNetworkingModificationTaggedOnly` statement. |
| `rds:DeleteDBSubnetGroup` | `subgrp` | **YES** (`rds:subgrp-tag/Project`) | Restricted to `arn:aws:rds:ap-southeast-2:575936991768:subgrp:*` with `Project=vit-carpool`. |
| `ec2:DeleteRoute` | `route-table` | **YES** | **OMITTED FROM POLICY.** Custom route tables are deleted atomically; individual route deletion is unnecessary. |

### 3.2 Safe Policy Statement Additions
The following two statements represent the minimum required, strictly scoped policy additions to enable Phase 1 execution and automated rollback:

```json
{
  "Sid": "VPCNetworkingDiscoveryAdditionsSydney",
  "Effect": "Allow",
  "Action": [
    "ec2:DescribeAvailabilityZones",
    "ec2:DescribeVpcAttribute",
    "ec2:DescribeSecurityGroupRules"
  ],
  "Resource": "*",
  "Condition": {
    "StringEquals": {
      "aws:RequestedRegion": "ap-southeast-2"
    }
  }
},
{
  "Sid": "VPCNetworkingRollbackTaggedOnly",
  "Effect": "Allow",
  "Action": [
    "ec2:DeleteVpc",
    "ec2:DeleteSubnet",
    "ec2:DeleteInternetGateway",
    "ec2:DetachInternetGateway",
    "ec2:DeleteRouteTable",
    "ec2:DisassociateRouteTable",
    "ec2:DeleteSecurityGroup",
    "ec2:DeleteVpcEndpoints"
  ],
  "Resource": "*",
  "Condition": {
    "StringEquals": {
      "aws:ResourceTag/Project": "vit-carpool",
      "aws:RequestedRegion": "ap-southeast-2"
    }
  }
},
{
  "Sid": "RDSDBSubnetGroupRollbackTaggedOnly",
  "Effect": "Allow",
  "Action": [
    "rds:DeleteDBSubnetGroup"
  ],
  "Resource": "arn:aws:rds:ap-southeast-2:575936991768:subgrp:*",
  "Condition": {
    "StringEquals": {
      "aws:ResourceTag/Project": "vit-carpool",
      "aws:RequestedRegion": "ap-southeast-2"
    }
  }
}
```

---

## 4. Cloudflare & Network Security Posture

### 4.1 Cloudflare Official CIDR Verification
The CIDR ranges configured in `vit-carpool-ec2-sg` were verified against Cloudflare's published API endpoints:
* **IPv4 CIDRs (15 blocks):** `173.245.48.0/20`, `103.21.244.0/22`, `103.22.200.0/22`, `103.31.4.0/22`, `141.101.64.0/18`, `108.162.192.0/18`, `190.93.240.0/20`, `188.114.96.0/20`, `197.234.240.0/22`, `198.41.128.0/17`, `162.158.0.0/15`, `104.16.0.0/13`, `104.24.0.0/14`, `172.64.0.0/13`, `131.0.72.0/22`.
* **IPv6 Ingress Invariant:** IPv6 CIDR blocks (`2400:cb00::/32`, etc.) are omitted entirely from the EC2 security group. Because the VPC does not allocate an IPv6 CIDR block and the security group contains zero IPv6 ingress rules, direct IPv6 origin bypass is impossible at layer 3.

### 4.2 Cloudflare Tunnel vs Public EC2 Origin
* **Cloudflare Tunnel (`cloudflared`):**
  - **Advantages:** Zero open inbound ports (not even 80/443). The EC2 instance can reside in a 100% private subnet with no public IP address or Elastic IP ($3.65/mo saved). Origin IP is completely hidden; port scanners encounter no listening socket.
  - **Prerequisite:** Cloudflare Tunnel **requires an active, registered domain name** delegated to Cloudflare DNS. Named production tunnels cannot be provisioned or routed without a verified Cloudflare zone.
* **Current Operational Reality (No Domain Owned):**
  - Because no production domain is currently owned or configured, Cloudflare Tunnel cannot be bound.
  - Therefore, the Phase 1 & 3 design uses an EC2 origin locked to Cloudflare's 15 IPv4 CIDRs via hypervisor security groups. This allows direct deployment readiness while preventing scanner access.
  - **Roadmap Recommendation:** Once the domain is purchased (Phase 5), the team can seamlessly migrate from the Cloudflare IP allowlist to Cloudflare Tunnel and decommission the public IP.

---

## 5. Internet Access Without NAT Gateway

### 5.1 Outbound Routing Architecture
The application instance resides in `vit-carpool-public-subnet-1a`. Its route table (`vit-carpool-public-rtb`) contains:
1. `10.0.0.0/16 -> local` (Intra-VPC).
2. `pl-6ca54005 -> vit-carpool-s3-endpoint` (Internal AWS S3 Gateway route).
3. `0.0.0.0/0 -> vit-carpool-igw` (Internet Gateway).

### 5.2 Dependency Outbound Flow Verification
* **GitHub Container Registry (`ghcr.io`):** Outbound HTTPS (443) via IGW.
* **Ubuntu OS Security Updates (`security.ubuntu.com`):** Outbound HTTP/HTTPS via IGW.
* **Amazon SES Transactional Emails (`email-smtp.ap-southeast-2.amazonaws.com:587`):** Outbound STARTTLS via IGW.
* **Mapbox Routing APIs (`api.mapbox.com:443`):** Outbound HTTPS via IGW.
* **AWS Systems Manager (SSM Session Manager):** EC2 communicates outbound with public SSM service endpoints (`ssm.ap-southeast-2.amazonaws.com`, etc.) via the IGW. No expensive Interface VPC Endpoints ($22/mo) or NAT Gateway ($41/mo) are required.

### 5.3 Public IPv4 Requirement & Elimination of NAT Costs
* **Requirement:** In AWS VPC, an Internet Gateway only routes packets for an EC2 instance if the instance possesses an assigned public IPv4 address.
* **Cost:** AWS charges **$0.005 / hour ($3.65 / month)** for any in-use or idle public IPv4 address.
* **Cost Comparison vs NAT Gateway:**
  - Provisioning a NAT Gateway: $0.056/hr = ~$40.88/mo + $0.056/GB data processing.
  - Public Subnet + Public IPv4: $0.005/hr = $3.65/mo.
  - **Net Savings:** **~$37.23 / month (~₹3,146 / month)**.

---

## 6. Execution, Rollback & Partial Failure Analysis

### 6.1 Atomic Rollback Ordering & Dependency Graph
If deployment halts at any step, the rollback procedure reverses the exact dependency tree:

```
Step 1: Revoke Security Group Ingress / Egress rules.
Step 2: Delete Security Groups (vit-carpool-rds-sg, then vit-carpool-ec2-sg).
Step 3: Delete RDS DB Subnet Group (vit-carpool-db-subnet-group).
Step 4: Delete S3 Gateway VPC Endpoint (vit-carpool-s3-endpoint).
Step 5: Disassociate & Delete Private Route Table (vit-carpool-private-rtb).
Step 6: Disassociate & Delete Public Route Table (vit-carpool-public-rtb).
Step 7: Delete Subnets (10.0.11.0/24, 10.0.10.0/24, 10.0.1.0/24).
Step 8: Detach and Delete Internet Gateway (vit-carpool-igw).
Step 9: Delete VPC (vit-carpool-vpc).
```

### 6.2 Deletion Blocker Invariants
1. **Network Interface (ENI) Retention:** Subnets cannot be deleted if active Elastic Network Interfaces exist. Because Phase 1 creates **zero EC2 instances and zero RDS databases**, zero ENIs will exist, guaranteeing clean subnet deletion.
2. **Security Group Cross-References:** `vit-carpool-rds-sg` references `vit-carpool-ec2-sg` on port 5432. The rollback script **must revoke this ingress rule first** before attempting to delete `vit-carpool-ec2-sg`, otherwise AWS returns `DependencyViolation`.
3. **Default VPC Isolation:** All rollback commands are guarded by `--vpc-id ${DEPLOYED_VPC_ID}` and tag filters. The account default VPC (`vpc-04f64d48b62090537`) cannot be targeted or affected.

---

## 7. Final Verdict & Required Pre-Conditions

### Verdict: **APPROVED WITH CONDITIONS**

Provisioning of Phase 1 may proceed **only after** the following conditions are satisfied:

1. **Condition 1 (IAM Policy Update):** Update `VITCarpoolDeployerPolicy` to include the read actions (`DescribeAvailabilityZones`, `DescribeVpcAttribute`, `DescribeSecurityGroupRules`) and the tag-scoped rollback actions before executing provisioning.
2. **Condition 2 (RDS Flag Invariant):** Document in Phase 2 provisioning scripts that `--availability-zone ap-southeast-2a` is a mandatory CLI parameter for `create-db-instance`.
3. **Condition 3 (Zero Paid Phase 1 Resources):** Strictly enforce that no Elastic IP or compute instances are allocated in Phase 1 scripts, maintaining the $0.00 Phase 1 commitment.
4. **Condition 4 (Domain Guard):** Retain all DNS and SES domain configuration in placeholder state until domain ownership is verified.

**STRICT PLANNING BOUNDARY ENFORCED:** Execution is stopped. Awaiting user authorization.

