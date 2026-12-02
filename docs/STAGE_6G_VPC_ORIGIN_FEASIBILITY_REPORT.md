# Stage 6G: CloudFront VPC Origin Feasibility, Encryption Reality, and Security-Group Reconciliation Report

**Project:** VIT Chennai Carpool  
**Target Environment:** AWS EC2 (`i-05f093ca0e4468d34`, `t4g.small`, ap-southeast-2, VPC `vpc-064578b7e6efa8f6c`), AWS RDS (`vit-carpool-prod-db`, private)  
**Date:** November 11, 2026  
**Status:** **INDEPENDENT TECHNICAL INVESTIGATION COMPLETE (STRICTLY ASSESSMENT-ONLY)**  
**Constraint Adherence:** 100% Non-Mutating. Zero VPC Origins created, zero EC2/RDS modifications, zero security group changes, zero container restarts, zero costs incurred.

---

## 1. Executive Summary & Core Architectural Determination

Stage 6G evaluates whether **Amazon CloudFront VPC Origins** (introduced late 2024) can provide a more secure, isolated architecture for the VIT Chennai Carpool staging deployment without purchasing a custom domain.

### Key Conclusions:
1. **AWS Subnet Requirement Correction:** AWS documentation explicitly dictates that **CloudFront VPC Origin resources MUST reside in a private subnet**. An origin in a public subnet **cannot** be specified as a VPC Origin. Because our existing EC2 instance resides in a public subnet (`subnet-08a7e60d40dd0764a`), it **cannot be used directly** as a VPC Origin without provisioning a replacement instance in a private subnet.
2. **Encryption Reality:** Like standard custom origins, **CloudFront VPC Origins configured for HTTPS strictly requires a certificate issued by a CA in the Mozilla Included CA Certificate List**. It **does NOT support self-signed certificates**; any self-signed cert on EC2 triggers an immediate `HTTP 502 Bad Gateway` error. VPC Origins with HTTP provides **private network isolation**, but **not cryptographic Layer 7 TLS encryption**.
3. **The Outbound Connectivity Blocker of a Private Subnet:** Moving EC2 to a private subnet to eliminate public exposure severs outbound internet connectivity. This breaks:
   - **External Web Push Delivery** (NestJS backend pushing to Google FCM / Apple APNs / Mozilla).
   - **Container Image Ingestion** from GitHub Container Registry (`ghcr.io`).
   - **AWS Systems Manager (SSM) Agent** communication.
   Restoring this connectivity requires an **AWS NAT Gateway (~$33.00/month)**, inflating monthly AWS spending by **85%**.
4. **Security Group Reconciliation & Quota Management:** Live inspection of `sg-0fbc32efb35b4b5ba` reveals **30 rules** (15 on port 80 and 15 on port 443). Rather than prematurely deleting Cloudflare rules before their dependencies are audited, the 55-weight CloudFront prefix list can be safely attached via a **second dedicated security group** on the EC2 ENI, completely bypassing the 60-rule per-SG limit.
5. **Recommendation & Verdict:** **Option A (Public EC2 Origin with Dual-Layer Shielding: Prefix List + Secret Header)** remains the safest, zero-additional-cost architecture for the closed beta pilot.

---

## 2. Issue 1: CloudFront VPC Origin Technical Compatibility & Subnet Mandate

### 2.1 AWS CLI and API Support for EC2 Targets
AWS CloudFront VPC Origins (`create-vpc-origin`) allows CloudFront distributions to route directly to internal VPC resources. The `VpcOriginEndpointConfig` API supports three resource types:
1. Internal Application Load Balancers (ALB)
2. Internal Network Load Balancers (NLB, non-TLS listeners)
3. **Direct EC2 Instances** via ARN

```bash
# Valid VPC Origin Endpoint Configuration structure:
aws cloudfront create-vpc-origin \
    --vpc-origin-endpoint-config '{
        "Name": "vit-carpool-ec2-vpc-origin",
        "Arn": "arn:aws:ec2:ap-southeast-2:891377159756:instance/i-05f093ca0e4468d34",
        "HTTPPort": 80,
        "HTTPSPort": 443,
        "OriginProtocolPolicy": "http-only"
    }'
```

### 2.2 Subnet Architecture & The Private Subnet Requirement

```
┌────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                              CORRECTION: AWS PRIVATE SUBNET REQUIREMENT                                │
├────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Official AWS Specification:                                                                            │
│ "The resource you specify for the VPC origin must be in a private subnet in your VPC.                 │
│  You cannot specify resources in a public subnet."                                                     │
├────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Status of Current EC2 Instance i-05f093ca0e4468d34:                                                    │
│ - Subnet: subnet-08a7e60d40dd0764a (vit-carpool-public-subnet-1a)                                      │
│ - Subnet Type: PUBLIC (Direct route to Internet Gateway igw-0b8ec298132ca5be4)                         │
│ - Association: Public IPv4 3.25.245.55 + Private IPv4 10.0.1.249                                      │
├────────────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Architectural Impact:                                                                                  │
│ Our current EC2 instance CANNOT be used as a CloudFront VPC Origin in its current location.           │
│ In AWS, an EC2 instance's subnet is immutable and cannot be modified after launch.                     │
│ To use VPC Origin, the instance MUST be migrated to a private subnet.                                 │
└────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

#### Steps Required to Relocate EC2 to a Private Subnet:
1. Stop instance `i-05f093ca0e4468d34`.
2. Create an Amazon Machine Image (AMI) from the root EBS volume.
3. Launch a replacement EC2 instance inside private subnet `subnet-00fe0263fe91c219e` (`10.0.10.0/24`) or a newly provisioned private application subnet.
4. Terminate the original public-subnet instance to prevent duplicate EBS/compute billing.
5. Update deployment scripts, IAM profile attachments, and local configuration paths.

---

## 3. Issue 2: Network Encryption Analysis for VPC Origins

### 3.1 How CloudFront Communicates with a VPC Origin
When a viewer accesses `https://dXXXXXXXX.cloudfront.net`:
1. Viewer negotiates TLS 1.3 with CloudFront edge POP.
2. CloudFront routes traffic across AWS's private global fiber network to the destination VPC in `ap-southeast-2`.
3. In the customer VPC, CloudFront attaches managed Elastic Network Interfaces (ENIs).
4. Traffic is routed from the CloudFront ENI to the EC2 private ENI over the VPC private network.

```
                           CLOUDFRONT VPC ORIGIN DATA PATH
                           
  [ Student Browser ] ────────── HTTPS (TLS 1.3) ──────────▶ [ CloudFront Edge POP ]
                                                                      │
                                                   (AWS Private Fiber Backbone)
                                                                      ▼
  [ Private Subnet ]                                      [ Customer VPC (Sydney) ]
  ┌───────────────────────────────────────────────────────────────────┴──────────────────────────────┐
  │                                                                                                  │
  │  [ CloudFront Managed ENI ] ────────── HTTP (Port 80) ──────────▶ [ EC2 Origin (10.0.10.x) ]     │
  │                                                                        │                         │
  │                                                                   (Docker Bridge)                │
  │                                                                        ▼                         │
  │                                                             [ Caddy -> NestJS / Web ]            │
  └──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 3.2 Private Network Connectivity vs. Cryptographic Encryption
- **Private Network Connectivity:** The packets traverse AWS Nitro hypervisor encapsulation within the VPC boundary. They never transit public internet routers or external peering links.
- **Cryptographic Encryption:** Plain HTTP over port 80 inside the VPC has **zero cryptographic cipher encryption at Layer 7**. The application payload travels in cleartext between the CloudFront ENI and the EC2 network stack.
- **Is HTTPS Supported on VPC Origins?**
  - Yes, CloudFront allows setting `OriginProtocolPolicy: "https-only"`.
  - **FATAL CERTIFICATE BLOCKER:** When configured for HTTPS, CloudFront **strictly enforces Mozilla Root CA verification** on VPC Origins.
  - If Caddy presents a self-signed certificate, CloudFront terminates the connection with:
    `HTTP 502 Bad Gateway` (`X-Cache: Error from cloudfront`).
  - Because public CAs (Let's Encrypt) do not issue certificates for private IPs (`10.0.10.x`) or `*.compute.amazonaws.com`, **HTTPS on VPC Origins is technically impossible on EC2 without a custom or dynamic domain**.

---

## 4. Issue 3: Private-Subnet Migration Costs & Outbound Egress Analysis

### 4.1 Itemized Cost Recalculation for Private-Subnet Architecture

Placing EC2 into a private subnet alters the networking cost baseline across several independent components:

```
┌────────────────────────────────────────────────────────┬──────────────────────┬────────────────────────┐
│ AWS Networking Component                               │ Public Subnet (Now)  │ Private Subnet (Migr.) │
├────────────────────────────────────────────────────────┼──────────────────────┼────────────────────────┤
│ **Public IPv4 Address Fee** ($0.005/hr * 730 hrs)      │ ~$3.65 / month       │ **$0.00** (Eliminated) │
│ **CloudFront VPC Origin Feature Charge**               │ N/A                  │ **$0.00** (Free Tier)  │
│ **AWS Managed NAT Gateway** ($0.045/hr * 730 hrs)      │ $0.00 (Not needed)   │ **~$32.85 / month**    │
│ **NAT Gateway Data Processing** ($0.045 / GB)          │ $0.00                │ **~$0.25 / month**     │
│ **EC2 Compute (`t4g.small`)**                          │ ~$12.26 / month      │ ~$12.26 / month        │
│ **RDS Database (`db.t4g.micro` + gp3 30GB)**           │ ~$16.59 / month      │ ~$16.59 / month        │
│ **RDS 7-Day Backup Retention**                         │ ~$1.20 / month       │ ~$1.20 / month         │
├────────────────────────────────────────────────────────┼──────────────────────┼────────────────────────┤
│ **TOTAL ESTIMATED MONTHLY AWS BILL**                   │ **~$33.70 / month**  │ **~$62.95 / month**    │
│ **NET INCREMENTAL MONTHLY COST**                       │ **$0.00** (Baseline) │ **+$29.25 / month**    │
└────────────────────────────────────────────────────────┴──────────────────────┴────────────────────────┘
```

### 4.2 Why VPC Interface Endpoints (PrivateLink) Cannot Replace a NAT Gateway
VPC Interface Endpoints allow instances in a private subnet to connect privately to AWS services without internet egress. However:
1. **SSM PrivateLink Cost:** Supporting AWS Systems Manager requires 3 endpoints (`ssm`, `ssmmessages`, `ec2messages`).
   - Pricing: $0.01 / AZ-hour = $7.30 / endpoint-month.
   - 3 endpoints $\times$ $7.30 = **$21.90 / month**.
2. **Fatal External Egress Blocker:** VPC Interface Endpoints only connect to AWS-hosted service endpoints. They **cannot** reach:
   - **GitHub Container Registry (`ghcr.io`):** Required to pull updated application Docker images.
   - **Google Firebase Cloud Messaging (`fcm.googleapis.com`):** Required to deliver Web Push notifications to Android and desktop Chrome users.
   - **Apple Push Notification Service (`push.apple.com`):** Required to deliver Web Push notifications to iOS Safari and macOS users.
   - **Mozilla Autopush (`updates.push.services.mozilla.com`):** Required for Firefox push delivery.
   - **Ubuntu Security Repositories (`ports.ubuntu.com`):** Required for OS package security patches.
3. **Conclusion:** VPC Endpoints cost $21.90/month and **still leave Web Push completely broken**. A full internet egress mechanism is mandatory.

---

### 4.3 Practical Low-Cost Outbound Connectivity Options Evaluated

To avoid the ~$33/month AWS Managed NAT Gateway, we evaluated all low-cost alternatives:

```
┌────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                              LOW-COST OUTBOUND CONNECTIVITY EVALUATION                                 │
├──────────────────────────┬──────────────────┬──────────────────────────────────────────────────────────┤
│ Option                   │ Monthly Cost     │ Feasibility & Operational Trade-offs                     │
├──────────────────────────┼──────────────────┼──────────────────────────────────────────────────────────┤
│ **1. Self-Managed NAT**   │ ~$6.72 / month   │ **Technically Feasible, High Operational Burden:**       │
│    **Instance**          │ (t4g.nano $3.07  │ Requires launching a tiny EC2 instance in the public     │
│    **(t4g.nano)**        │  + IPv4 $3.65)   │ subnet with IP forwarding and iptables MASQUERADE.       │
│                          │                  │ Trade-offs: Single point of failure (SPOF); if it halts, │
│                          │                  │ push notifications and SSM immediately fail; requires    │
│                          │                  │ ongoing OS patching, health monitoring, and route mgmt. │
├──────────────────────────┼──────────────────┼──────────────────────────────────────────────────────────┤
│ **2. Lambda Push Relay** │ ~$0.20 / month   │ **High Architectural Rework:**                           │
│                          │ (Execution costs)│ Offload Web Push dispatch from NestJS to a Lambda        │
│                          │                  │ running in public internet.                              │
│                          │                  │ Trade-offs: Requires rewriting notification service,     │
│                          │                  │ adding API Gateway/SQS bridge, and still doesn't solve  │
│                          │                  │ SSM or GHCR image pulls.                                 │
├──────────────────────────┼──────────────────┼──────────────────────────────────────────────────────────┤
│ **3. Retain Public Subnet│ **$0.00 extra**  │ **Recommended:** EC2 uses existing Internet Gateway for  │
│    **with Strict SG**    │ (Keeps baseline  │ outbound Web Push, GHCR, and SSM. Inbound traffic is     │
│    **(Option A)**        │  $3.65 IPv4 fee) │ 100% blocked from public by CloudFront prefix list.      │
└──────────────────────────┴──────────────────┴──────────────────────────────────────────────────────────┘
```

---

## 5. Issue 4: Security Group Reconciliation & Dependency Management

### 5.1 Authoritative Audit of Live Security Group `sg-0fbc32efb35b4b5ba`
A live query of `sg-0fbc32efb35b4b5ba` via AWS Boto3 revealed the exact, ground-truth rule structure:

```
Total Inbound Rule Entries: 2
├── Port 80 (HTTP):   15 distinct Cloudflare IPv4 CIDR ranges
└── Port 443 (HTTPS): 15 distinct Cloudflare IPv4 CIDR ranges
Total Inbound Rules:  30 rules
SSH (Port 22):         0 rules (Completely closed; SSM Session Manager in use)
```

### 5.2 Dependency Audit: Why Cloudflare Rules Must Not Be Blindly Deleted
Before modifying or revoking the 30 Cloudflare rules:
1. **Historical Context:** These 30 rules were provisioned to allow Cloudflare reverse proxies to reach Caddy during earlier staging tests.
2. **Current Dependency Verification:**
   - Are any DNS records (e.g. testing hostnames, third-party monitoring, or webhook integrations) still resolving to Cloudflare proxies?
   - While the primary project requirement is to use the AWS-provided hostname or CloudFront, **we must verify that no external testing scripts or team members currently access the staging environment via a Cloudflare-proxied endpoint**.
   - Premature deletion would immediately sever active connections if any undocumented dependency exists.

### 5.3 Solving the Quota Collision: The Two-Security-Group Architecture
The AWS default quota is **60 rules per security group**.
- Adding the 55-weight CloudFront prefix list (`com.amazonaws.global.cloudfront.origin-facing`) to `sg-0fbc32efb35b4b5ba` ($30 + 55 = 85$) violates the quota and throws `RulesPerSecurityGroupLimitExceeded`.

#### Production-Grade Solution: Dedicated CloudFront Security Group
AWS EC2 Elastic Network Interfaces (ENIs) allow attaching **up to 5 security groups** to a single instance. Security group rules are evaluated as a **logical OR** (permissive).

```
                      TWO-SECURITY-GROUP ATTACHMENT ARCHITECTURE
                      
  EC2 Network Interface (eni-0c1598f48039c089d / 10.0.1.249)
  │
  ├── Attached SG 1: sg-0fbc32efb35b4b5ba (vit-carpool-ec2-sg)
  │   └── 30 Rules: Preserves legacy Cloudflare access during verification window (30 / 60 rules used)
  │
  └── Attached SG 2: sg-0xxxxxxxxxxxxxxxxx (vit-carpool-cloudfront-sg) [NEW]
      └── 1 Rule: Inbound Port 80 restricted to com.amazonaws.global.cloudfront.origin-facing (55 / 60 rules used)
```

**Benefits of this Approach:**
1. **Zero Quota Conflict:** Both security groups remain comfortably under the 60-rule limit ($30 \le 60$ and $55 \le 60$).
2. **Zero Downtime / Zero Risk:** Preserves existing Cloudflare rules until a formal decommissioning check is signed off.
3. **Clean Decommissioning:** Once Cloudflare access is verified to be 100% unused, `sg-0fbc32efb35b4b5ba` can be updated or detached cleanly without touching CloudFront ingress.

---

## 6. Issue 5: Multi-Layer Security Architecture Breakdown

To avoid conflating network isolation with cryptographic encryption, we explicitly distinguish the **five independent security boundaries**:

```
┌────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                              FIVE-LAYER SECURITY ARCHITECTURE MODEL                                                    │
├──────────────────────────┬────────────────────────────┬─────────────────────────────┬──────────────────────────────────────────────────┤
│ Security Layer           │ Mechanism                  │ Protected Threat            │ Unprotected Threat (Gaps)                        │
├──────────────────────────┼────────────────────────────┼─────────────────────────────┼──────────────────────────────────────────────────┤
│ **1. Viewer-to-CF TLS**  │ TLS 1.3 via Amazon Trust   │ Eavesdropping / tampering   │ Does NOT protect origin transit; terminates      │
│                          │ Services on cloudfront.net │ on public internet / WiFi   │ at CloudFront edge POP.                          │
├──────────────────────────┼────────────────────────────┼─────────────────────────────┼──────────────────────────────────────────────────┤
│ **2. CF-to-Origin TLS**  │ Cryptographic TLS between  │ Interception across cloud   │ **NOT ACTIVE in Option A/B.** Requires public CA │
│                          │ edge POP and EC2 origin    │ backbone / internal network │ cert; CloudFront rejects self-signed (HTTP 502). │
├──────────────────────────┼────────────────────────────┼─────────────────────────────┼──────────────────────────────────────────────────┤
│ **3. Private VPC**       │ Geneve/VXLAN encapsulation │ External internet routing   │ **NOT TLS.** Cleartext HTTP payloads still exist │
│    **Connectivity**      │ over AWS Nitro hypervisor  │ of raw IP packets           │ inside virtual network buffers.                  │
├──────────────────────────┼────────────────────────────┼─────────────────────────────┼──────────────────────────────────────────────────┤
│ **4. Network Access**    │ EC2 Security Groups        │ Direct port scanning        │ Allows ANY CloudFront distribution to connect    │
│    **Restriction (L3/4)**│ (55-rule Prefix List)      │ (Shodan, mass-scanners)     │ unless paired with Layer 7 verification.         │
├──────────────────────────┼────────────────────────────┼─────────────────────────────┼──────────────────────────────────────────────────┤
│ **5. Application Secret**│ 256-bit `X-Origin-Verify`  │ Rogue CloudFront distros    │ Relies on secret secrecy; does not encrypt       │
│    **Validation (L7)**   │ header checked by Caddy    │ or internal spoofing        │ packet contents on the wire.                     │
└──────────────────────────┴────────────────────────────┴─────────────────────────────┴──────────────────────────────────────────────────┘
```

---

## 7. Comparative Architectural Matrix

```
┌────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                                 COMPREHENSIVE ARCHITECTURAL COMPARISON                                                     │
├────────────────────────────┬─────────────────────────────┬─────────────────────────────┬───────────────────────────┬───────────────────────┤
│ Evaluation Dimension       │ Option A: Public EC2 Origin │ Option B: Private EC2 VPC   │ Option C: Private EC2 VPC │ Option D: DuckDNS +   │
│                            │ + HTTP + Prefix List        │ Origin + HTTP               │ Origin + HTTPS            │ HTTPS Origin          │
├────────────────────────────┼─────────────────────────────┼─────────────────────────────┼───────────────────────────┼───────────────────────┤
│ **1. Viewer-to-CF TLS**    │ **TLS 1.3 (ATS Managed)**   │ **TLS 1.3 (ATS Managed)**   │ **TLS 1.3 (ATS Managed)** │ **TLS 1.3 (ATS)**     │
├────────────────────────────┼─────────────────────────────┼─────────────────────────────┼───────────────────────────┼───────────────────────┤
│ **2. CF-to-Origin TLS**    │ **None** (Plain HTTP across │ **None** (Plain HTTP inside │ **FAILED:** CloudFront    │ **Full TLS 1.3**      │
│                            │ AWS private fiber backbone) │ VPC private virtual network)│ rejects self-signed (502) │ (Let's Encrypt Public)│
├────────────────────────────┼─────────────────────────────┼─────────────────────────────┼───────────────────────────┼───────────────────────┤
│ **3. Network Isolation**   │ High (Port 80 restricted to │ **Maximum** (Zero public IP;│ N/A (Handshake fails)     │ Low (Port 443 open to │
│                            │ CloudFront POPs via SG)     │ isolated in private VPC)    │                           │ public internet)      │
├────────────────────────────┼─────────────────────────────┼─────────────────────────────┼───────────────────────────┼───────────────────────┤
│ **4. Total Monthly Bill**  │ **~$33.70 / month**         │ **~$62.95 / month**         │ N/A                       │ **~$33.70 / month**   │
│                            │ (Baseline AWS costs)        │ (+ $32.85 NAT Gateway)      │                           │ (Baseline AWS costs)  │
├────────────────────────────┼─────────────────────────────┼─────────────────────────────┼───────────────────────────┼───────────────────────┤
│ **5. Web Push Dispatch**   │ **100% Operational**        │ **BROKEN without NAT Gate** │ Non-functional            │ **100% Operational**  │
│                            │ (Direct via existing IGW)   │ (Cannot reach FCM / APNs)   │                           │ (Direct via IGW)      │
├────────────────────────────┼─────────────────────────────┼─────────────────────────────┼───────────────────────────┼───────────────────────┤
│ **6. Operational           │ **Low** (Uses existing EC2, │ **High** (AMI migration,    │ Very High                 │ **High** (Dynamic DNS │
│    Complexity**            │ dual-SG avoids quota cliff) │ NAT routing, route tables)  │                           │ cron, renewal alerts) │
├────────────────────────────┼─────────────────────────────┼─────────────────────────────┼───────────────────────────┼───────────────────────┤
│ **7. Rollback Velocity**   │ **< 1 minute** (Drop SG     │ **10–15 minutes** (Subnet   │ N/A                       │ < 1 minute (Revert    │
│                            │ rule; instance unaffected)  │ rerouting, ENI detach)      │                           │ Caddy config)         │
└────────────────────────────┴─────────────────────────────┴─────────────────────────────┴───────────────────────────┴───────────────────────┘
```

---

## 8. Final Risk-Acceptance Checklist for Option A

By selecting **Architecture Option A (Public EC2 Origin with Dual-Layer Shielding)** for the closed beta pilot, the engineering team formally accepts and documents the following technical risks:

- [ ] **1. Acceptance of Unencrypted Origin Transit (HTTP at Layer 7):**
  - **Risk:** Traffic between CloudFront edge POPs and the EC2 origin travels over plain HTTP (port 80).
  - **Mitigation:** Traffic traverses AWS's private global fiber network (not public transit) and is restricted at Layer 3/4 to CloudFront origin IPs.
  - **Context:** For a 50-commuter closed beta on campus, this risk is categorized as **Low to Acceptable**.
- [ ] **2. Acceptance of Application-Level Origin Verification Dependency:**
  - **Risk:** Any AWS user can configure a CloudFront distribution pointing to our IP unless filtered by Caddy.
  - **Mitigation:** A cryptographically random 256-bit token (`X-Origin-Verify`) stored in SSM Parameter Store is injected by our distribution; Caddy immediately drops requests without this header with HTTP 403.
- [ ] **3. Acceptance of Public Hostname Format:**
  - **Risk:** The application URL is `https://dXXXXXXXX.cloudfront.net` rather than a custom university domain.
  - **Mitigation:** Onboarding instructions will explicitly inform student beta testers that this is the official, verified staging endpoint.
- [ ] **4. Acceptance of AWS Infrastructure Baseline Budget:**
  - **Risk:** Ongoing monthly spend of **~$33.70 / month** (EC2 `t4g.small` ~$12.26, IPv4 fee ~$3.65, RDS `db.t4g.micro` + gp3 ~$16.59, Backups ~$1.20).
  - **Confirmation:** CloudFront adds **$0.00 incremental cost**.
- [ ] **5. Mandatory Pre-Flight Verification on Physical Mobile Devices:**
  - Verify Web Push notification delivery to Android (Chrome) and iOS 16.4+ (Safari PWA Home Screen).
  - Verify live GPS WebSocket tracking latency (< 250ms) without edge disconnects.
  - Verify dynamic API cache disabling (`Cache-Control: no-cache, no-store`) to prevent cross-user session leakage.

---

## 9. Final Recommendation & Authoritative Verdict

### Final Verdict: **`GO FOR ARCHITECTURE OPTION A`**
**VPC Origin Verdict:** **`NO-GO FOR CLOUDFRONT VPC ORIGINS (OPTION B / C)`**

#### Summary of Implementation Steps (Pending Explicit Approval):
1. **Provision Dedicated CloudFront Security Group:** Create `vit-carpool-cloudfront-sg` with TCP port 80 allowed from `com.amazonaws.global.cloudfront.origin-facing` (55 rules). Attach as a second SG to the EC2 ENI (leaving existing Cloudflare rules intact).
2. **Generate Secret Header:** Generate 256-bit random token; store in SSM Parameter Store (`/vit-carpool/production/CLOUDFRONT_ORIGIN_SECRET`).
3. **Provision CloudFront Distribution:** Create distribution pointing to EC2 public DNS over HTTP (port 80), injecting `X-Origin-Verify`, with `AllViewer` request policy and `CachingDisabled` on dynamic routes.
4. **Update Caddy Configuration:** Bind Caddy to port 80 and enforce `X-Origin-Verify` validation.
5. **Execute Physical Device Verification Checklist:** Validate Web Push, WebSockets, and authentication before onboarding the 50 pilot students.

*Assessment-Only: No AWS infrastructure, security groups, EC2 networking, or application code were modified during this turn.*
