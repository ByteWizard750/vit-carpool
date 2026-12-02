# AWS Phase 1 — Implementation Readiness & Validation Audit Report

**Project:** VIT Chennai Carpool  
**Target AWS Account:** `575936991768`  
**Target Region:** `ap-southeast-2` (Sydney, Australia)  
**Execution Role:** `arn:aws:iam::575936991768:role/VITCarpoolDeployerRole`  
**Document Status:** READY FOR USER AUTHORIZATION  
**Audit Date:** November 10, 2026  

---

## 1. Executive Summary & Verification Verdict

The preparation and static validation phase for **AWS Phase 1 (Networking & VPC Architecture)** is complete. All scripts, manifests, and IAM policy amendments have been generated, statically verified, and validated against the AWS Access Analyzer inside the authenticated AWS Sydney (`ap-southeast-2`) session.

* **Provisioning Cost:** **$0.00 / month (₹0.00)**. All Phase 1 components are 100% free primitives.
* **IAM Policy Validation:** **PASS (0 findings)**. AWS Access Analyzer reported zero errors, warnings, or suggestions.
* **Script Syntax Validation:** **PASS**. All three scripts (`provision-phase1.sh`, `cleanup-phase1.sh`, `verify-phase1.sh`) verified cleanly under `bash -n` locally and inside Amazon Linux 2023 CloudShell.
* **Infrastructure State:** **ZERO AWS resources modified or provisioned**. No VPC, subnets, gateways, route tables, endpoints, security groups, EC2 instances, RDS instances, NAT Gateways, or Elastic IPs have been created.

---

## 2. Deliverables Summary

| Artifact | File Path | Scope & Status |
| :--- | :--- | :--- |
| **Provisioning Script** | [`scripts/provision-phase1.sh`](file:///Users/rohan/Vit-Carpool/scripts/provision-phase1.sh) | Creates VPC, IGW, 3 subnets, route tables, S3 endpoint, DB subnet group, 2 SGs, and writes atomic `.phase1-manifest.json`. |
| **Cleanup / Rollback Script** | [`scripts/cleanup-phase1.sh`](file:///Users/rohan/Vit-Carpool/scripts/cleanup-phase1.sh) | Reverse-order teardown with circular SG reference resolution, default VPC protection, and manifest archival. |
| **Verification Script** | [`scripts/verify-phase1.sh`](file:///Users/rohan/Vit-Carpool/scripts/verify-phase1.sh) | 12-point automated audit verifying CIDRs, DNS flags, AZ mapping, SG rules, route tables, and zero paid resources. |
| **Proposed IAM Policy** | [`scripts/iam-deployer-policy-proposed.json`](file:///Users/rohan/Vit-Carpool/scripts/iam-deployer-policy-proposed.json) | Scoped IAM additions for discovery, ingress revocation, and tagged rollback. |
| **Cost Validation Model** | [`docs/AWS_PHASE_1_COST_VALIDATION.md`](file:///Users/rohan/Vit-Carpool/docs/AWS_PHASE_1_COST_VALIDATION.md) | Fully reconciled with production baseline: $0.00 (Phase 1) and $65.67/mo (Phases 1–5). |
| **Architectural Plan** | [`docs/AWS_PHASE_1_NETWORKING_PLAN.md`](file:///Users/rohan/Vit-Carpool/docs/AWS_PHASE_1_NETWORKING_PLAN.md) | Complete topology, CIDRs, route tables, and Cloudflare hypervisor rules. |
| **Security Audit** | [`docs/AWS_PHASE_1_SECURITY_REVIEW.md`](file:///Users/rohan/Vit-Carpool/docs/AWS_PHASE_1_SECURITY_REVIEW.md) | Service Authorization analysis, intra-AZ co-location proof, and domain transition plan. |

---

## 3. Live IAM Access Analyzer Validation Evidence

The proposed deployer policy was uploaded to CloudShell Sydney (`ap-southeast-2`) and validated using the `aws accessanalyzer validate-policy` API:

```bash
aws accessanalyzer validate-policy \
  --policy-document file:///home/cloudshell-user/scripts/iam-deployer-policy-proposed.json \
  --policy-type IDENTITY_POLICY \
  --region ap-southeast-2
```

### Raw Output from CloudShell
```json
{
    "findings": []
}
```

* **Errors:** `0`
* **Warnings:** `0`
* **Suggestions:** `0`
* **Security Warnings:** `0`

---

## 4. Proposed IAM Policy Modification Diff

The changes between the live Phase 0 policy ([`scripts/iam-deployer-policy.json`](file:///Users/rohan/Vit-Carpool/scripts/iam-deployer-policy.json)) and the proposed policy ([`scripts/iam-deployer-policy-proposed.json`](file:///Users/rohan/Vit-Carpool/scripts/iam-deployer-policy-proposed.json)) are strictly scoped to resources bearing `Project=vit-carpool` in `ap-southeast-2`:

```diff
--- scripts/iam-deployer-policy.json
+++ scripts/iam-deployer-policy-proposed.json
@@ -55,11 +55,40 @@
         "ec2:ModifySubnetAttribute",
         "ec2:AuthorizeSecurityGroupIngress",
         "ec2:AuthorizeSecurityGroupEgress",
+        "ec2:RevokeSecurityGroupIngress",
         "ec2:RevokeSecurityGroupEgress"
       ],
       "Resource": [
         "arn:aws:ec2:ap-southeast-2:575936991768:subnet/*",
         "arn:aws:ec2:ap-southeast-2:575936991768:security-group/*"
+      ],
+      "Condition": {
+        "StringEquals": {
+          "aws:ResourceTag/Project": "vit-carpool",
+          "aws:RequestedRegion": "ap-southeast-2"
+        }
+      }
+    },
+    {
+      "Sid": "VPCNetworkingRollbackTaggedOnly",
+      "Effect": "Allow",
+      "Action": [
+        "ec2:DeleteVpc",
+        "ec2:DeleteSubnet",
+        "ec2:DeleteInternetGateway",
+        "ec2:DetachInternetGateway",
+        "ec2:DeleteRouteTable",
+        "ec2:DisassociateRouteTable",
+        "ec2:DeleteSecurityGroup",
+        "ec2:DeleteVpcEndpoints"
+      ],
+      "Resource": [
+        "arn:aws:ec2:ap-southeast-2:575936991768:vpc/*",
+        "arn:aws:ec2:ap-southeast-2:575936991768:subnet/*",
+        "arn:aws:ec2:ap-southeast-2:575936991768:internet-gateway/*",
+        "arn:aws:ec2:ap-southeast-2:575936991768:route-table/*",
+        "arn:aws:ec2:ap-southeast-2:575936991768:security-group/*",
+        "arn:aws:ec2:ap-southeast-2:575936991768:vpc-endpoint/*"
       ],
       "Condition": {
         "StringEquals": {
@@ -73,12 +102,15 @@
       "Effect": "Allow",
       "Action": [
         "ec2:DescribeVpcs",
+        "ec2:DescribeVpcAttribute",
         "ec2:DescribeSubnets",
         "ec2:DescribeInternetGateways",
         "ec2:DescribeRouteTables",
         "ec2:DescribeVpcEndpoints",
         "ec2:DescribePrefixLists",
         "ec2:DescribeSecurityGroups",
+        "ec2:DescribeSecurityGroupRules",
+        "ec2:DescribeAvailabilityZones",
         "ec2:DescribeAddresses",
         "ec2:DescribeInstances",
         "ec2:DescribeInstanceStatus",
@@ -230,6 +262,18 @@
       }
     },
     {
+      "Sid": "RDSDBSubnetGroupRollbackTaggedOnly",
+      "Effect": "Allow",
+      "Action": "rds:DeleteDBSubnetGroup",
+      "Resource": "arn:aws:rds:ap-southeast-2:575936991768:subgrp:*",
+      "Condition": {
+        "StringEquals": {
+          "aws:ResourceTag/Project": "vit-carpool",
+          "aws:RequestedRegion": "ap-southeast-2"
+        }
+      }
+    },
+    {
       "Sid": "S3BucketProvisioningAndPolicy",
       "Effect": "Allow",
       "Action": [
```

> [!IMPORTANT]
> **Live Policy Status:** The live policy attached to `VITCarpoolDeployerRole` has **NOT** been modified. Applying this policy is pending your explicit authorization.

---

## 5. Exact AWS API Execution Sequence

### 5.1 Provisioning Sequence (`scripts/provision-phase1.sh`)
1. `sts:AssumeRole` (assume `VITCarpoolDeployerRole` with Sydney regional endpoint).
2. `ec2:DescribeVpcs` (verify default VPC `vpc-04f64d48b62090537` remains isolated).
3. `ec2:CreateVpc` (CIDR `10.0.0.0/16`, tagged `Project=vit-carpool`).
4. `ec2:ModifyVpcAttribute` (enable `enableDnsSupport` & `enableDnsHostnames`).
5. `ec2:CreateInternetGateway` & `ec2:AttachInternetGateway`.
6. `ec2:CreateSubnet` $\times$ 3:
   - `10.0.1.0/24` in `ap-southeast-2a` (public).
   - `10.0.10.0/24` in `ap-southeast-2a` (private DB 1).
   - `10.0.11.0/24` in `ap-southeast-2b` (private DB 2).
7. `ec2:ModifySubnetAttribute` (enable `MapPublicIpOnLaunch` on public subnet only).
8. `ec2:CreateRouteTable` $\times$ 2 (`public-rt` & `private-db-rt`).
9. `ec2:CreateRoute` (`0.0.0.0/0` -> IGW on `public-rt`).
10. `ec2:AssociateRouteTable` $\times$ 3 (associate subnets with corresponding route tables).
11. `ec2:CreateVpcEndpoint` (Gateway endpoint `com.amazonaws.ap-southeast-2.s3` on `public-rt`).
12. `rds:CreateDBSubnetGroup` (`vit-carpool-db-subnet-group` covering subnets in `2a` and `2b`).
13. `ec2:CreateSecurityGroup` $\times$ 2 (`vit-carpool-ec2-sg` & `vit-carpool-rds-sg`).
14. `ec2:AuthorizeSecurityGroupIngress` (30 rules for 15 Cloudflare IPv4 CIDRs on 80/443; port 22 closed).
15. `ec2:AuthorizeSecurityGroupIngress` (port 5432 on RDS SG sourced from EC2 SG).
16. `ec2:RevokeSecurityGroupEgress` (revoke default `0.0.0.0/0` egress on RDS SG).
17. Write `.phase1-manifest.json`.

### 5.2 Rollback / Cleanup Sequence (`scripts/cleanup-phase1.sh`)
1. Read `.phase1-manifest.json` and verify VPC ID $\neq$ default VPC.
2. `ec2:RevokeSecurityGroupIngress` (break cross-reference between RDS SG and EC2 SG).
3. `ec2:DeleteSecurityGroup` (delete RDS SG, then EC2 SG).
4. `rds:DeleteDBSubnetGroup` (delete DB subnet group).
5. `ec2:DeleteVpcEndpoints` (delete S3 gateway endpoint).
6. `ec2:DisassociateRouteTable` & `ec2:DeleteRouteTable` (route tables deleted atomically).
7. `ec2:DeleteSubnet` (delete 3 subnets).
8. `ec2:DetachInternetGateway` & `ec2:DeleteInternetGateway`.
9. `ec2:DeleteVpc` (delete custom VPC).
10. Archive `.phase1-manifest.json`.

### 5.3 Automated Verification Sequence (`scripts/verify-phase1.sh`)
- Evaluates 12 distinct assertions against live AWS API query endpoints.
- Specifically verifies `MapPublicIpOnLaunch=false` on DB subnets, Port 22 is not open, S3 gateway endpoint is active, and explicitly confirms 0 EC2 instances, 0 RDS databases, 0 NAT Gateways, and 0 Elastic IPs.

---

## 6. Safety & Rollback Verification

```
SAFETY CONTROL MATRIX:
[✓] Hardcoded Account Guard: Account 575936991768 strictly validated before any API call.
[✓] Regional STS Guard: ap-southeast-2 regional endpoint enforced.
[✓] Default VPC Protection: Explicit inequality check ensures vpc-04f64d48b62090537 is never touched.
[✓] Least Privilege Tagging: All created resources enforce Project=vit-carpool.
[✓] Tag Keys Whitelist: Uses only allowed keys: [Project, Name, Environment, ManagedBy, Type, BootstrapExecutionId].
[✓] Zero Paid Resources: Zero compute, NAT, or Elastic IP allocations.
[✓] Reversible Dependency Order: Circular SG dependencies broken before deletion.
[✓] No External CLI Dependencies: Zero jq requirement; pure Python3 and AWS CLI queries.
```

---

## 7. Awaiting Explicit Approval

All preparatory work is finalized. To proceed with live provisioning:
1. User authorization is required to apply `scripts/iam-deployer-policy-proposed.json` to `VITCarpoolDeployerRole`.
2. User authorization is required to execute `bash scripts/provision-phase1.sh`.

No AWS resources have been or will be modified without your explicit instruction.

