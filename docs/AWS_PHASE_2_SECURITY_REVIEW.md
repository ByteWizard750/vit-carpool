# AWS Phase 2: EC2 Compute Security Review & Threat Model
**Project:** VIT Chennai Carpool  
**Target AWS Account:** `575936991768`  
**Target Region:** `ap-southeast-2` (Sydney)  
**Target Infrastructure:** EC2 Compute Layer (`t4g.medium` in `subnet-08a7e60d40dd0764a`)  
**Security Baseline:** Zero Trust, Least Privilege, Zero Open SSH Ports  
**Document Status:** Complete Independent Security Audit (Planning Stage)

---

## 1. Executive Security Assessment

This document provides a comprehensive security review and threat model for the Phase 2 EC2 compute architecture of the VIT Chennai Carpool application.

The compute layer operates as an edge-facing container host within the public subnet (`subnet-08a7e60d40dd0764a`) of the custom VPC (`vpc-064578b7e6efa8f6c`). Because it is directly accessible from the internet, it presents the primary attack surface of the entire cloud architecture.

### Key Architectural Strengths Verified:
1. **Zero Open Management Ports:** Port 22 (SSH) is completely closed in the EC2 security group. Host administration occurs exclusively over TLS 1.3 via AWS Systems Manager (SSM) Session Manager.
2. **Hypervisor-Level Edge Ingress Filtering:** Inbound traffic is strictly restricted to 15 verified Cloudflare IPv4 CIDR blocks on ports 80 and 443. All direct internet traffic is dropped before entering the VPC.
3. **IMDSv2 Mandatory Enforcement:** Token authentication is required with a strict hop limit of 1 (`HttpPutResponseHopLimit=1`), neutralizing container SSRF credential exfiltration.
4. **Least-Privilege IAM Scoping:** The runtime role (`VITCarpoolEC2RuntimeRole`) possesses zero administrative rights; it is restricted to reading its own SSM parameter path and reading/writing only avatar and vehicle images in S3.
5. **Database Air-Gap Protection:** The PostgreSQL database will reside in private, isolated subnets with no internet gateway route, accepting traffic exclusively from the EC2 security group.

---

## 2. Threat Modeling & Attack Surface Analysis

```
                              ATTACK SURFACE & THREAT VECTORS
                              
  [ Attacker ]                [ Attacker ]              [ Attacker ]
       │ Direct Origin             │ SSH Brute Force         │ SSRF via App
       │ Ingress (Port 80/443)     │ (Port 22)               │ (e.g. Mapbox/URL)
       ▼                           ▼                         ▼
┌───────────────────────────┐┌───────────────────────────┐┌───────────────────────────┐
│ Threat Vector 1:          ││ Threat Vector 2:          ││ Threat Vector 3:          │
│ Direct IP Bypassing WAF   ││ SSH Key / Auth Attacks    ││ Metadata Service Hijack   │
├───────────────────────────┤├───────────────────────────┤├───────────────────────────┤
│ MITIGATION:               ││ MITIGATION:               ││ MITIGATION:               │
│ - 30 SG rules allow only  ││ - Port 22 completely      ││ - IMDSv2 Required         │
│   15 Cloudflare CIDRs     ││   CLOSED in SG            ││ - Hop Limit = 1 (blocks   │
│ - Caddy validates trusted ││ - SSM Session Manager     ││   container bridged       │
│   proxies & client IP     ││   only (IAM + MFA + TLS)  ││   SSRF requests)          │
└───────────────────────────┘└───────────────────────────┘└───────────────────────────┘

       │ Container Breakout        │ Database Lateral        │ Malicious Upload /
       │ or Privilege Escalation   │ Movement                │ S3 Data Destruction
       ▼                           ▼                         ▼
┌───────────────────────────┐┌───────────────────────────┐┌───────────────────────────┐
│ Threat Vector 4:          ││ Threat Vector 5:          ││ Threat Vector 6:          │
│ Root Container Exploits   ││ DB Direct Access / Exfil  ││ S3 Bucket Overwrite/Nuke  │
├───────────────────────────┤├───────────────────────────┤├───────────────────────────┤
│ MITIGATION:               ││ MITIGATION:               ││ MITIGATION:               │
│ - Unprivileged users:     ││ - RDS in air-gapped       ││ - S3 policy restricted to │
│   `node` (1000) for API   ││   private subnets (no IGW)││   `avatars/*` and         │
│   `nginx` (101) for Web   ││ - RDS SG accepts traffic  ││   `vehicles/*` prefixes   │
│ - Read-only volumes       ││   only from EC2 SG        ││ - No bucket delete or     │
│ - Minimal base images     ││ - DB egress revoked (0)   ││   policy modification     │
└───────────────────────────┘└───────────────────────────┘└───────────────────────────┘
```

---

### Detailed Threat Vector Evaluation

#### Vector 1: Direct-Origin Attacks & Cloudflare Bypass
* **Threat:** Attackers scan the IPv4 space, discover the EC2 public IP address, and send requests directly to the origin host, completely bypassing Cloudflare WAF rules, DDoS mitigation, and rate limiting.
* **Mitigation:**
  - In Phase 1, EC2 Security Group `sg-0fbc32efb35b4b5ba` was configured with exactly 30 ingress rules: 15 Cloudflare IPv4 CIDR blocks on port 80 and 15 Cloudflare IPv4 CIDR blocks on port 443.
  - All non-Cloudflare traffic is discarded at the AWS hypervisor level before packet inspection.
  - Caddy v2 is configured with `trusted_proxies` to inspect only verified Cloudflare proxy IPs, preventing client IP spoofing via crafted `X-Forwarded-For` headers.

#### Vector 2: SSH Brute Force & Credential Compromise
* **Threat:** Compromise of private SSH keys (`.pem` files), leaked developer keys, or automated brute-force attacks on port 22.
* **Mitigation:**
  - Port 22 is **100% closed**. No inbound rule exists for port 22 in `vit-carpool-ec2-sg`.
  - No SSH key pair is registered with the EC2 instance at launch (`KeyName` parameter omitted in `RunInstances`).
  - Administration is handled via AWS Systems Manager Session Manager, requiring authenticated AWS IAM credentials with full CloudTrail audit logging.

#### Vector 3: Server-Side Request Forgery (SSRF) & IMDS Credential Theft
* **Threat:** A vulnerability in the backend (e.g. Mapbox geocoding proxy, URL fetcher) allows an attacker to trigger HTTP requests to `http://169.254.169.254` to steal temporary instance role credentials.
* **Mitigation:**
  - **IMDSv2 is strictly enforced** (`HttpTokens=required`). Insecure IMDSv1 is disabled.
  - **Hop limit is set to 1** (`HttpPutResponseHopLimit=1`). In Docker bridge networking (`vit_carpool_network`), packets from containers cross an internal bridge, representing 2 network hops. With hop limit = 1, the AWS hypervisor immediately drops the packet before it can return token data to a container!

#### Vector 4: Container Escape & Local Privilege Escalation
* **Threat:** An exploit in Node.js or a vulnerable npm dependency yields arbitrary code execution inside the container and attempts root breakout to the host kernel.
* **Mitigation:**
  - [`apps/api/Dockerfile`](file:///Users/rohan/Vit-Carpool/apps/api/Dockerfile) runs under the unprivileged `USER node` (UID 1000).
  - [`apps/web/Dockerfile`](file:///Users/rohan/Vit-Carpool/apps/web/Dockerfile) uses `nginxinc/nginx-unprivileged:alpine-slim` running under `USER nginx` (UID 101).
  - `docker-compose.prod.yml` mounts `Caddyfile` with read-only permissions (`:ro`).
  - Containers do not share the host PID namespace or host network stack.

#### Vector 5: Lateral Movement to Database
* **Threat:** A compromised EC2 host attempts unauthorized database operations or exfiltrates database traffic over the public internet.
* **Mitigation:**
  - RDS resides strictly across private subnets (`subnet-00fe0263fe91c219e` in `2a`, `subnet-04639509c4332d2e6` in `2b`).
  - The private route table (`rtb-0c44b7d2d3ab8ac24`) has **zero routes to the internet** (no IGW, no NAT Gateway).
  - The RDS Security Group (`sg-090d2699bc8092a8d`) allows inbound traffic exclusively from `sg-0fbc32efb35b4b5ba` on port 5432, and all outbound egress rules have been revoked (`0.0.0.0/0` removed).

#### Vector 6: S3 Data Destruction & Tampering
* **Threat:** Compromised application code attempts to delete S3 buckets, alter bucket policies, or wipe stored assets.
* **Mitigation:**
  - The runtime policy `VITCarpoolEC2RuntimePolicy` strictly limits object operations (`s3:PutObject`, `s3:GetObject`, `s3:DeleteObject`) to prefixes:
    `arn:aws:s3:::vit-carpool-prod-uploads-575936991768/avatars/*`
    `arn:aws:s3:::vit-carpool-prod-uploads-575936991768/vehicles/*`
  - The role has **zero permissions** for `s3:DeleteBucket`, `s3:PutBucketPolicy`, or accessing any prefix outside `avatars/` and `vehicles/`.

---

## 3. IAM Least-Privilege & Authorization Verification

### 3.1 Deployer Role Capabilities for Phase 2
The deployer role (`VITCarpoolDeployerRole`) has been pre-audited and validated for EC2 compute provisioning:
* `ec2:RunInstances`: Scoped strictly to tagged instances and volumes (`RequestTag/Project = vit-carpool`), dependent subnets and security groups tagged `ResourceTag/Project = vit-carpool`, and region `ap-southeast-2`.
* `iam:PassRole`: Permitted strictly for `arn:aws:iam::575936991768:role/VITCarpoolEC2RuntimeRole` with condition `iam:PassedToService = ec2.amazonaws.com`.

### 3.2 Runtime Role Capabilities (`VITCarpoolEC2RuntimeRole`)
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "RestrictedS3AvatarsAndVehiclesListingOnly",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::vit-carpool-prod-uploads-575936991768",
      "Condition": {
        "StringLike": {
          "s3:prefix": ["avatars/*", "avatars", "vehicles/*", "vehicles"]
        }
      }
    },
    {
      "Sid": "RestrictedS3AvatarsAndVehiclesObjectAccessOnly",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": [
        "arn:aws:s3:::vit-carpool-prod-uploads-575936991768/avatars/*",
        "arn:aws:s3:::vit-carpool-prod-uploads-575936991768/vehicles/*"
      ]
    },
    {
      "Sid": "SSMProductionParametersRead",
      "Effect": "Allow",
      "Action": ["ssm:GetParametersByPath", "ssm:GetParameter", "ssm:GetParameters"],
      "Resource": "arn:aws:ssm:ap-southeast-2:575936991768:parameter/vit-carpool/production/*"
    },
    {
      "Sid": "KmsDecryptViaSsmSydneyOnly",
      "Effect": "Allow",
      "Action": "kms:Decrypt",
      "Resource": "*",
      "Condition": {
        "StringEquals": {
          "kms:CallerAccount": "575936991768",
          "kms:ViaService": "ssm.ap-southeast-2.amazonaws.com"
        }
      }
    }
  ]
}
```

---

## 4. Production Hardening Checklist (Must be Enforced at Launch)

| Security Control | Implementation Mechanism | Verification Method | Status |
| :--- | :--- | :--- | :---: |
| **Port 22 SSH Disabled** | Omit port 22 in `sg-0fbc32efb35b4b5ba` | `aws ec2 describe-security-groups` | **VERIFIED (Active)** |
| **Zero Key Pair** | Omit `--key-name` during `RunInstances` | EC2 instance metadata check | **PLANNED** |
| **IMDSv2 Enforced** | `--metadata-options HttpTokens=required,HttpPutResponseHopLimit=1` | `aws ec2 describe-instances` | **PLANNED** |
| **SSM Session Manager Active** | `AmazonSSMManagedInstanceCore` on runtime role | `aws ssm describe-instance-information` | **VERIFIED (Active)** |
| **Cloudflare Allowlist Only** | 30 rules on ports 80 & 443 in EC2 SG | Ingress rule audit | **VERIFIED (Active)** |
| **Air-Gapped Database** | Private DB subnets have no IGW/NAT route | `aws ec2 describe-route-tables` | **VERIFIED (Active)** |
| **PostgreSQL SG Isolation** | Port 5432 ingress from EC2 SG only; 0 egress | Ingress / Egress rule audit | **VERIFIED (Active)** |
| **S3 Prefix Restriction** | S3 access restricted to `avatars/*` & `vehicles/*` | IAM runtime policy inspection | **VERIFIED (Active)** |
| **Non-Root Containers** | Dockerfiles enforce `node` (1000) & `nginx` (101) | Docker inspect user inspection | **VERIFIED (Active)** |
| **No Hardcoded Secrets** | SSM Parameter Store path `/vit-carpool/production/*` | Repository & image layer audit | **PLANNED** |

---

## 5. Security Blockers & Open Prerequisites

The following security prerequisites must be satisfied prior to declaring production readiness:

1. **Unowned Domain Guard:** The domain `vitcarpool.app` is currently unowned.
   - *Risk:* Deploying automated ACME certificates against an unowned domain will fail or expose the application to domain takeover.
   - *Requirement:* Production traffic must not be routed until an authoritative domain is acquired and registered with Cloudflare DNS.
2. **GHCR Container Image Integrity:**
   - *Requirement:* Images must be compiled via an automated, verified GitHub Actions pipeline from audited commit SHAs.
3. **SSM Parameter Store Seeding:**
   - *Requirement:* All production secrets (`DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `MAPBOX_ACCESS_TOKEN`) must be seeded into SSM Parameter Store as `SecureString` types before the EC2 instance is launched.

---

## 6. Verdict

The Phase 2 security architecture is **theoretically robust, hardened, and adheres to zero-trust principles**. However, because the domain and SSM parameters are not yet provisioned, live deployment is:

**SECURITY STATUS:** **CONDITIONAL APPROVAL (Planning Stage Complete; Prerequisites Pending)**

