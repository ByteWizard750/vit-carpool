# AWS Phase 1 — Networking & VPC Architecture Plan (Production)

**Project:** VIT Chennai Carpool  
**Target AWS Account:** `575936991768`  
**Target Region:** `ap-southeast-2` (Sydney, Australia)  
**Execution Identity:** `arn:aws:iam::575936991768:role/VITCarpoolDeployerRole`  
**Runtime Identity:** `arn:aws:iam::575936991768:role/VITCarpoolEC2RuntimeRole`  
**Runtime Instance Profile:** `arn:aws:iam::575936991768:instance-profile/VITCarpoolEC2InstanceProfile`  
**Document Revision:** 1.0.0 (Phase 1 Engineering & Audit Specification)  
**Status:** **AUDIT & DESIGN COMPLETE — PENDING EXPLICIT USER APPROVAL TO EXECUTE**  

---

> [!IMPORTANT]
> **STRICT EXECUTION BOUNDARY NOTICE**  
> In accordance with project instructions, **zero cloud infrastructure has been created or modified**.  
> No VPC, subnets, route tables, internet gateways, security groups, endpoints, or Elastic IPs have been provisioned.  
> No IAM policies or roles have been modified.  
> This document details the audited architecture, empirical permission tests, Sydney cost evidence, rollback mechanics, and pre-execution gates.

---

## 1. Network Architecture Diagram

The production architecture implements a dual-tier Multi-AZ network topology designed to isolate stateful database assets from public internet exposure while eliminating recurring NAT Gateway charges.

```mermaid
flowchart TD
    subgraph Internet ["Public Internet & Cloudflare Edge"]
        CF["Cloudflare Anycast Network<br/>(DDoS Protection, WAF, Edge SSL)"]
        Scanners["Direct Port Scanners & Public Traffic"]
    end

    subgraph AWS ["AWS Asia Pacific Sydney (ap-southeast-2) - Account 575936991768"]
        subgraph VPC ["VPC: vit-carpool-vpc (10.0.0.0/16)<br/>DNS Support: Enabled | DNS Hostnames: Enabled"]
            IGW["Internet Gateway: vit-carpool-igw"]
            S3_GW["S3 Gateway VPC Endpoint<br/>vit-carpool-s3-endpoint<br/>(Prefix List: pl-6ca54005 | Cost: $0.00)"]

            subgraph AZ_A ["Availability Zone: ap-southeast-2a"]
                subgraph PubSubnet ["Public Subnet: vit-carpool-public-subnet-1a<br/>CIDR: 10.0.1.0/24 (251 usable IPs)<br/>MapPublicIpOnLaunch: true"]
                    EC2_SG{"Security Group: vit-carpool-ec2-sg<br/>Inbound: 80 & 443 (Cloudflare CIDRs ONLY)<br/>Inbound 22: STRICTLY CLOSED<br/>Outbound: 0.0.0.0/0 ALL"}
                    EC2["EC2 Application Instance<br/>(t4g.medium - Graviton2 ARM64)<br/>Instance Profile: VITCarpoolEC2InstanceProfile<br/>Caddy Proxy + NestJS API + SPA"]
                end

                subgraph PrivSubnetA ["Private DB Subnet A: vit-carpool-private-db-subnet-1a<br/>CIDR: 10.0.10.0/24 (251 usable IPs)<br/>MapPublicIpOnLaunch: false"]
                    RDS_SG{"Security Group: vit-carpool-rds-sg<br/>Inbound: Port 5432 (vit-carpool-ec2-sg ONLY)<br/>Outbound: REVOKED (Zero Egress)"}
                    RDS["Amazon RDS PostgreSQL Primary<br/>(db.t4g.small - Graviton2)<br/>PubliclyAccessible: false"]
                end
            end

            subgraph AZ_B ["Availability Zone: ap-southeast-2b"]
                subgraph PrivSubnetB ["Private DB Subnet B: vit-carpool-private-db-subnet-1b<br/>CIDR: 10.0.11.0/24 (251 usable IPs)<br/>MapPublicIpOnLaunch: false"]
                    RDS_Standby["RDS Subnet Group Member<br/>(Required for AWS DB Subnet Group compliance)"]
                end
            end

            subgraph RouteTables ["Routing Infrastructure"]
                RT_Pub["Public Route Table: vit-carpool-public-rtb<br/>- 10.0.0.0/16 -> local<br/>- 0.0.0.0/0 -> vit-carpool-igw<br/>- pl-6ca54005 -> vit-carpool-s3-endpoint"]
                RT_Priv["Private Route Table: vit-carpool-private-rtb<br/>- 10.0.0.0/16 -> local<br/>(No route to IGW | No NAT Gateway)"]
            end
        end

        S3_Bucket[("Amazon S3 Bucket<br/>vit-carpool-prod-uploads-575936991768")]
    end

    %% Ingress Flows
    CF -->|HTTPS:443 / HTTP:80| EC2_SG
    Scanners -.->|Blocked at Hypervisor| EC2_SG
    EC2_SG --> EC2

    %% Subnet Associations
    PubSubnet -.-> RT_Pub
    PrivSubnetA -.-> RT_Priv
    PrivSubnetB -.-> RT_Priv

    %% Database Flows
    EC2 -->|PostgreSQL:5432 (Same AZ: $0.00)| RDS_SG
    RDS_SG --> RDS

    %% Egress Flows
    EC2 -->|Internet Egress: GHCR, SES, Mapbox| IGW
    EC2 -->|S3 Uploads / Avatars / Vehicles| S3_GW
    S3_GW --> S3_Bucket
```

---

## 2. Resource Inventory & Allocation

Every resource created in Phase 1 strictly complies with regional and project tagging standards.

| Resource Logical Identifier | Resource Type | AWS Resource Name | IPv4 CIDR / ID | AZ / Location | Mandatory Tags |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **VPC** | `AWS::EC2::VPC` | `vit-carpool-vpc` | `10.0.0.0/16` | Sydney (`ap-southeast-2`) | `Project=vit-carpool`<br/>`Name=vit-carpool-vpc`<br/>`Environment=production`<br/>`ManagedBy=vit-carpool-deployer`<br/>`Type=network-vpc` |
| **Public Subnet** | `AWS::EC2::Subnet` | `vit-carpool-public-subnet-1a` | `10.0.1.0/24` | `ap-southeast-2a` | `Project=vit-carpool`<br/>`Name=vit-carpool-public-subnet-1a`<br/>`Environment=production`<br/>`ManagedBy=vit-carpool-deployer`<br/>`Type=network-subnet-public` |
| **Private DB Subnet A** | `AWS::EC2::Subnet` | `vit-carpool-private-db-subnet-1a` | `10.0.10.0/24` | `ap-southeast-2a` | `Project=vit-carpool`<br/>`Name=vit-carpool-private-db-subnet-1a`<br/>`Environment=production`<br/>`ManagedBy=vit-carpool-deployer`<br/>`Type=network-subnet-private` |
| **Private DB Subnet B** | `AWS::EC2::Subnet` | `vit-carpool-private-db-subnet-1b` | `10.0.11.0/24` | `ap-southeast-2b` | `Project=vit-carpool`<br/>`Name=vit-carpool-private-db-subnet-1b`<br/>`Environment=production`<br/>`ManagedBy=vit-carpool-deployer`<br/>`Type=network-subnet-private` |
| **Internet Gateway** | `AWS::EC2::InternetGateway` | `vit-carpool-igw` | N/A (Attached to VPC) | Sydney (`ap-southeast-2`) | `Project=vit-carpool`<br/>`Name=vit-carpool-igw`<br/>`Environment=production`<br/>`ManagedBy=vit-carpool-deployer`<br/>`Type=network-igw` |
| **Public Route Table** | `AWS::EC2::RouteTable` | `vit-carpool-public-rtb` | Associates `10.0.1.0/24` | Sydney (`ap-southeast-2`) | `Project=vit-carpool`<br/>`Name=vit-carpool-public-rtb`<br/>`Environment=production`<br/>`ManagedBy=vit-carpool-deployer`<br/>`Type=network-rtb-public` |
| **Private Route Table** | `AWS::EC2::RouteTable` | `vit-carpool-private-rtb` | Associates `10.0.10.0/24` & `10.0.11.0/24` | Sydney (`ap-southeast-2`) | `Project=vit-carpool`<br/>`Name=vit-carpool-private-rtb`<br/>`Environment=production`<br/>`ManagedBy=vit-carpool-deployer`<br/>`Type=network-rtb-private` |
| **S3 Gateway Endpoint** | `AWS::EC2::VPCEndpoint` | `vit-carpool-s3-endpoint` | Prefix List: `pl-6ca54005` | Sydney (`ap-southeast-2`) | `Project=vit-carpool`<br/>`Name=vit-carpool-s3-endpoint`<br/>`Environment=production`<br/>`ManagedBy=vit-carpool-deployer`<br/>`Type=network-endpoint-s3` |
| **DB Subnet Group** | `AWS::RDS::DBSubnetGroup` | `vit-carpool-db-subnet-group` | Contains Subnets `1a` & `1b` | Multi-AZ (`2a` + `2b`) | `Project=vit-carpool`<br/>`Name=vit-carpool-db-subnet-group`<br/>`Environment=production`<br/>`ManagedBy=vit-carpool-deployer`<br/>`Type=rds-subnet-group` |
| **EC2 Security Group** | `AWS::EC2::SecurityGroup` | `vit-carpool-ec2-sg` | Attached to VPC | Sydney (`ap-southeast-2`) | `Project=vit-carpool`<br/>`Name=vit-carpool-ec2-sg`<br/>`Environment=production`<br/>`ManagedBy=vit-carpool-deployer`<br/>`Type=security-group-ec2` |
| **RDS Security Group** | `AWS::EC2::SecurityGroup` | `vit-carpool-rds-sg` | Attached to VPC | Sydney (`ap-southeast-2`) | `Project=vit-carpool`<br/>`Name=vit-carpool-rds-sg`<br/>`Environment=production`<br/>`ManagedBy=vit-carpool-deployer`<br/>`Type=security-group-rds` |

---

## 3. Security Group Rules & Traffic Matrix

### 3.1 Application Security Group (`vit-carpool-ec2-sg`)
The EC2 security group strictly implements **Origin Shielding**. Direct connections from automated vulnerability scanners, campus IPs, or internet bots are dropped at the hypervisor.

* **Inbound Rules (Cloudflare Edge Only):**
  Ports 80 (HTTP) and 443 (HTTPS) accept traffic **exclusively** from Cloudflare's published CIDR blocks.

  | Rule # | Protocol | Port Range | Source CIDR / Principal | Description / Justification |
  | :---: | :---: | :---: | :---: | :--- |
  | 1 | TCP | 80, 443 | `173.245.48.0/20` | Cloudflare Edge Anycast Range 1 |
  | 2 | TCP | 80, 443 | `103.21.244.0/22` | Cloudflare Edge Anycast Range 2 |
  | 3 | TCP | 80, 443 | `103.22.200.0/22` | Cloudflare Edge Anycast Range 3 |
  | 4 | TCP | 80, 443 | `103.31.4.0/22` | Cloudflare Edge Anycast Range 4 |
  | 5 | TCP | 80, 443 | `141.101.64.0/18` | Cloudflare Edge Anycast Range 5 |
  | 6 | TCP | 80, 443 | `108.162.192.0/18`| Cloudflare Edge Anycast Range 6 |
  | 7 | TCP | 80, 443 | `190.93.240.0/20` | Cloudflare Edge Anycast Range 7 |
  | 8 | TCP | 80, 443 | `188.114.96.0/20` | Cloudflare Edge Anycast Range 8 |
  | 9 | TCP | 80, 443 | `197.234.240.0/22`| Cloudflare Edge Anycast Range 9 |
  | 10 | TCP | 80, 443 | `198.41.128.0/17` | Cloudflare Edge Anycast Range 10 |
  | 11 | TCP | 80, 443 | `162.158.0.0/15`  | Cloudflare Edge Anycast Range 11 |
  | 12 | TCP | 80, 443 | `104.16.0.0/13`   | Cloudflare Edge Anycast Range 12 |
  | 13 | TCP | 80, 443 | `104.24.0.0/14`   | Cloudflare Edge Anycast Range 13 |
  | 14 | TCP | 80, 443 | `172.64.0.0/13`   | Cloudflare Edge Anycast Range 14 |
  | 15 | TCP | 80, 443 | `131.0.72.0/22`   | Cloudflare Edge Anycast Range 15 |

* **SSH Port 22: STRICTLY CLOSED.**  
  No SSH inbound rule exists. EC2 administration occurs exclusively via encrypted AWS Systems Manager (SSM) Session Manager sessions (`VITCarpoolEC2InstanceProfile`).
* **Outbound Rules:**
  - `0.0.0.0/0` All Traffic allowed: Enables outbound container pulls (GitHub Container Registry `ghcr.io`), Ubuntu OS security patches (`security.ubuntu.com`), transactional email submission to Amazon SES SMTP (`email-smtp.ap-southeast-2.amazonaws.com:587`), and Mapbox geocoding APIs (`api.mapbox.com:443`).

### 3.2 Database Security Group (`vit-carpool-rds-sg`)
The database security group enforces strict network isolation for PostgreSQL:

* **Inbound Rules:**
  | Protocol | Port | Source Security Group | Description / Justification |
  | :---: | :---: | :---: | :--- |
  | TCP | 5432 | `vit-carpool-ec2-sg` | Allows PostgreSQL connections exclusively from instances belonging to the application security group. Direct CIDR ingress is blocked. |

* **Outbound Rules:**
  - **DEFAULT EGRESS REVOKED (`RevokeSecurityGroupEgress`).**  
    AWS security groups default to `0.0.0.0/0 ALL`. The provisioning script explicitly removes this default rule. Managed RDS only replies to inbound TCP queries over established stateful sockets; it never initiates outbound sessions. Zero egress prevents data exfiltration.

---

## 4. Cost Analysis (Sydney Region: `ap-southeast-2`)

### 4.1 Networking Resource Pricing Evidence

| Cloud Resource | Specification | Pricing Unit (Sydney) | Estimated Monthly Cost (USD) | Estimated Monthly Cost (INR @ ₹84.50) |
| :--- | :--- | :--- | :---: | :---: |
| **VPC & Subnets** | Custom VPC + 3 Subnets | Free | **$0.00** | **₹0.00** |
| **Internet Gateway** | 1 Attached IGW | Free | **$0.00** | **₹0.00** |
| **Route Tables** | 2 Custom Route Tables | Free | **$0.00** | **₹0.00** |
| **S3 Gateway Endpoint** | Gateway type (`pl-6ca54005`) | Free ($0.00/hr, $0.00/GB) | **$0.00** | **₹0.00** |
| **NAT Gateway** | **OMITTED** (Redundant) | Saves $0.056/hr + $0.056/GB | **$0.00** (Saved ~$41/mo) | **₹0.00** (Saved ~₹3,460) |
| **Public IPv4 Address** | 0 allocated in Phase 1 | $0.005/hr (Deferred to Phase 3) | **$0.00** | **₹0.00** |
| **Elastic IP** | 0 allocated in Phase 1 | $0.005/hr idle/in-use (Phase 3) | **$0.00** | **₹0.00** |
| **Intra-AZ Data Transfer** | EC2 $\leftrightarrow$ RDS in `2a` | $0.00/GB (Same AZ) | **$0.00** | **₹0.00** |
| **S3 Data Transfer** | EC2 $\leftrightarrow$ S3 via VPCE | $0.00/GB (Private backbone) | **$0.00** | **₹0.00** |
| **Internet Data Egress** | First 100 GB Free Tier | $0.00 (< 30 GB/mo expected) | **$0.00** | **₹0.00** |
| **Security Groups** | 2 Custom Security Groups | Free | **$0.00** | **₹0.00** |
| **DB Subnet Group** | RDS DB Subnet Group metadata | Free | **$0.00** | **₹0.00** |
| **CloudWatch Metrics** | Basic 5-min monitoring | Free | **$0.00** | **₹0.00** |
| **VPC Flow Logs** | Disabled in Phase 1 | $0.00 | **$0.00** | **₹0.00** |
| **TOTAL (Phase 1)** | **Free Foundations Only** | | **$0.00 / mo** | **₹0.00 / month** |

> [!TIP]
> **Zero Runaway Cost Guarantee for Phase 1:**  
> Phase 1 provisions **only $0.00 resources**. Even if the deployment were to halt or fail mid-execution, **zero recurring AWS charges will be incurred**. Elastic IP allocation and EC2/RDS compute are strictly gated in Phases 2 and 3.

### 4.2 Promotional Credit Eligibility Breakdown
The account possesses **$100.00 in active promotional credits** valid through May 3, 2027:
* **Eligible Services:** EC2 Graviton2 compute, EBS `gp3` storage, RDS PostgreSQL compute and storage, S3 standard storage, CloudWatch metrics and alarms, and data transfer egress beyond 100 GB.
* **Non-Eligible Services (Billed Separately):**
  - Domain registration fees through ICANN / Route 53 registrar (if purchased via AWS).
  - AWS India Goods and Services Tax (18% GST).
  - Third-party AWS Marketplace software.

---

## 5. IAM Deployer Permission Gap Analysis

### 5.1 Empirical Verification via CloudShell Live Testing
On November 10, 2026, an empirical capability test was executed from the CloudShell session under assumed role `VITCarpoolDeployerRole` (`AROAYMGEFCIMKC6OEFQAF:phase1-preflight-audit`). The results confirmed:

| AWS API Action | Tested In Live Environment | Result | Root Cause Analysis |
| :--- | :---: | :---: | :--- |
| `ec2:DescribeVpcs` | Assumed Deployer Role | **OK** (Returned default VPC `vpc-04f64d48b62090537`) | Allowed by `EC2DiscoveryReadOnlySydney`. |
| `ec2:DescribeSubnets` | Assumed Deployer Role | **OK** (Returned 3 default subnets in `172.31.0.0/16`) | Allowed by `EC2DiscoveryReadOnlySydney`. |
| `ec2:DescribePrefixLists` | Assumed Deployer Role | **OK** (Identified `pl-6ca54005` for Sydney S3) | Allowed by `EC2DiscoveryReadOnlySydney`. |
| `ec2:DescribeSecurityGroups` | Assumed Deployer Role | **OK** (Returned default SG) | Allowed by `EC2DiscoveryReadOnlySydney`. |
| `ec2:DescribeInternetGateways`| Assumed Deployer Role | **OK** (Returned default IGW) | Allowed by `EC2DiscoveryReadOnlySydney`. |
| `ec2:DescribeVpcEndpoints` | Assumed Deployer Role | **OK** (0 endpoints present) | Allowed by `EC2DiscoveryReadOnlySydney`. |
| `rds:DescribeDBSubnetGroups`| Assumed Deployer Role | **OK** (0 subnet groups present) | Allowed by `RDSManagementSydney`. |
| `ec2:DescribeAvailabilityZones` | Assumed Deployer Role | **ERR: `UnauthorizedOperation`** | **MISSING** from `EC2DiscoveryReadOnlySydney`. |
| `ec2:DescribeVpcAttribute` | Assumed Deployer Role | **ERR: `UnauthorizedOperation`** | **MISSING** from `EC2DiscoveryReadOnlySydney`. |
| `ec2:DescribeSecurityGroupRules`| Assumed Deployer Role | **MISSING** | Required by modern AWS CLI SG inspection. |

### 5.2 Rollback / Deletion Permission Gap
Inspection of [`scripts/iam-deployer-policy.json`](file:///Users/rohan/Vit-Carpool/scripts/iam-deployer-policy.json) revealed that `VITCarpoolDeployerRole` has **zero deletion or disassociation permissions** for networking resources:
* **Missing Forward Read Operations:**
  - `ec2:DescribeAvailabilityZones`
  - `ec2:DescribeVpcAttribute`
  - `ec2:DescribeSecurityGroupRules`
* **Missing Rollback Operations:**
  - `ec2:DeleteVpc`
  - `ec2:DeleteSubnet`
  - `ec2:DeleteInternetGateway`
  - `ec2:DetachInternetGateway`
  - `ec2:DeleteRouteTable`
  - `ec2:DeleteRoute`
  - `ec2:DisassociateRouteTable`
  - `ec2:DeleteSecurityGroup`
  - `ec2:DeleteVpcEndpoints`
  - `ec2:RevokeSecurityGroupIngress` (Currently only `RevokeSecurityGroupEgress` is allowed)
  - `rds:DeleteDBSubnetGroup`

### 5.3 Proposed Minimum Scoped IAM Policy Additions
To maintain least privilege while allowing automated deployment and atomic rollback, the following statement additions are required in `VITCarpoolDeployerPolicy`:

1. **Add `ec2:RevokeSecurityGroupIngress`** to the existing `VPCNetworkingModificationTaggedOnly` statement.
2. **Add read discovery actions:**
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
}
```
3. **Add EC2 rollback deletion actions (scoped strictly by `Project=vit-carpool` and `ap-southeast-2`):**
```json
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
}
```
4. **Add RDS DB Subnet Group rollback action:**
```json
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

> [!NOTE]
> `ec2:DeleteRoute` is deliberately omitted because deleting custom route tables (`vit-carpool-public-rtb` and `vit-carpool-private-rtb`) automatically destroys all contained routes atomically, avoiding unnecessary broad route-deletion grants.
> 
> The condition `aws:ResourceTag/Project: vit-carpool` prevents `VITCarpoolDeployerRole` from ever deleting, modifying, or detaching default VPC resources, guaranteeing account-level safety.

---

## 6. Dependency Ordering & Provisioning Sequence

The Phase 1 provisioning workflow executes in 11 sequential, dependency-ordered steps:

```mermaid
flowchart TD
    S1["1. Create VPC (10.0.0.0/16) + Tag Project=vit-carpool"] --> S2["2. Enable DNS Support & DNS Hostnames"]
    S2 --> S3["3. Create Internet Gateway + Attach to VPC"]
    S3 --> S4["4. Create 3 Subnets (Public 1a, Private 1a, Private 1b)"]
    S4 --> S5["5. Enable MapPublicIpOnLaunch on Public Subnet"]
    S5 --> S6["6. Create Public Route Table + Add 0.0.0.0/0 -> IGW"]
    S6 --> S7["7. Associate Public Route Table with Public Subnet 1a"]
    S7 --> S8["8. Create Private Route Table + Associate with Subnets 1a & 1b"]
    S8 --> S9["9. Create S3 Gateway VPC Endpoint (pl-6ca54005) on Public RT"]
    S9 --> S10["10. Create RDS DB Subnet Group (Subnets 1a + 1b)"]
    S10 --> S11["11. Create Security Groups (vit-carpool-ec2-sg & vit-carpool-rds-sg)"]
    S11 --> S12["12. Apply Cloudflare IP Allowlist & Revoke RDS Egress"]
```

---

## 7. Rollback & Recovery Procedure

If any operation fails during Phase 1 execution, the rollback script (`scripts/cleanup-phase1.sh`) reverses the dependency graph in strict reverse order:

```
1. Revoke Security Group ingress/egress rules.
2. Delete Security Groups (`vit-carpool-rds-sg`, then `vit-carpool-ec2-sg`).
3. Delete RDS DB Subnet Group (`vit-carpool-db-subnet-group`).
4. Delete S3 Gateway VPC Endpoint (`vit-carpool-s3-endpoint`).
5. Disassociate and delete Private Route Table (`vit-carpool-private-rtb`).
6. Disassociate and delete Public Route Table (`vit-carpool-public-rtb`).
7. Delete Subnets (`10.0.11.0/24`, `10.0.10.0/24`, `10.0.1.0/24`).
8. Detach and delete Internet Gateway (`vit-carpool-igw`).
9. Delete VPC (`vit-carpool-vpc`).
```

### Safety Invariants & Deletion Blocker Handling:
1. **Manifest-Driven Ownership:** Cleanup only deletes resource IDs explicitly recorded in the `.phase1-manifest.json` file generated during the current execution.
2. **Tag Verification Gate:** Every deletion call confirms `Project=vit-carpool`. The default VPC (`vpc-04f64d48b62090537`) can never be modified or deleted.
3. **Explicit Error Trapping:** Rollback halts on any unexpected API error rather than suppressing failures.
4. **Security Group Cross-Reference Dependency:** `vit-carpool-rds-sg` references `vit-carpool-ec2-sg` on port 5432. Rollback explicitly revokes this ingress rule prior to deleting `vit-carpool-ec2-sg`, preventing `DependencyViolation` errors.
5. **Zero ENI Guarantee:** Subnets cannot be deleted if active Elastic Network Interfaces (ENIs) exist. Because Phase 1 provisions zero compute and zero databases, 0 ENIs will exist, guaranteeing clean subnet deletion.

---

## 8. Pre-Execution Checklist & Stage Gates

Before executing Phase 1 provisioning, the following verification gates must pass:

- [x] Phase 0 IAM bootstrap complete and verified (`VITCarpoolDeployerRole` and `VITCarpoolEC2RuntimeRole` active).
- [x] Sydney target region confirmed (`ap-southeast-2`).
- [x] Default VPC inspected and documented (`vpc-04f64d48b62090537` in `172.31.0.0/16`).
- [x] S3 Gateway Prefix List confirmed for Sydney (`pl-6ca54005`).
- [x] Availability zones confirmed (`ap-southeast-2a` and `ap-southeast-2b`).
- [x] Zero NAT Gateway architecture validated ($0.00 cost verified).
- [x] Public IPv4 / Elastic IP allocation deferred to Phase 3 ($0.00 Phase 1 verified).
- [ ] **Condition 1:** IAM Deployer Policy update applied (adding `DescribeAvailabilityZones`, `DescribeVpcAttribute`, `DescribeSecurityGroupRules`, and scoped rollback actions).
- [ ] **Condition 2:** RDS same-AZ placement invariant enforced (requiring `--availability-zone ap-southeast-2a` in Phase 2).
- [ ] **Condition 3:** Explicit user authorization granted to execute Phase 1.

---

## 9. Next Action & Authorization Request

Phase 1 planning and audit are complete. No AWS resources have been provisioned.

**Audit Verdict:** **APPROVED WITH CONDITIONS**  
*Condition: Update `VITCarpoolDeployerRole` with the minimum required discovery and rollback statements before triggering execution.*

**Execution is halted. Awaiting your explicit approval to proceed.**

