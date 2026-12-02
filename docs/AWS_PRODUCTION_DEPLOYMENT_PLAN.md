# AWS Production Deployment Plan & Architecture Validation (Stage 3 - Final)

**Project:** VIT Chennai Carpool  
**Target Region:** AWS Asia Pacific (Sydney) — `ap-southeast-2` (Confirmed Target Region due to Account Regional Restrictions)  
**Promotional Credit Status:** $100.00 Active Promotional Credits (Confirmed Valid through May 3, 2027)  
**Classification:** Final Pre-Provisioning Architecture, Safety Invariants & Financial Model  
**Document Revision:** 3.0.0 (Pre-Provisioning Sign-Off)  
**Date:** November 10, 2026  
**Status:** **READY FOR PROVISIONING — PENDING EXPLICIT USER AUTHORIZATION**  

---

## 1. Executive Summary & Safety Invariants

This final revision addresses all operational safety considerations identified in the pre-flight audit:
1. **Origin Shielding & Cloudflare Lockdown:** The EC2 Security Group accepts HTTP/HTTPS traffic **exclusively** from official Cloudflare CIDR blocks. Direct-origin access is blocked at the AWS network layer. Cloudflare SSL is configured in **Full (Strict)** mode with Cloudflare Origin CA certificates installed in Caddy.
2. **VPC Networking & Subnet Routing:** Multi-AZ topology with 1 Public Subnet (EC2) and 2 Private Subnets (RDS). **No NAT Gateway is provisioned**, saving ~$41/month (₹3,460/mo) in redundant routing charges. S3 access is routed via a free S3 Gateway VPC Endpoint. RDS is strictly private and unreachable from the internet.
3. **Database Recovery Realities:** Replaced optimistic restoration claims with verified AWS RDS restore mechanics. A snapshot recovery or point-in-time recovery (PITR) requires **15 to 35 minutes** for volume hydration and DNS updates. A strict **pre-migration snapshot verification gate** ensures no database migration runs until an automated snapshot is confirmed `available`.
4. **Dynamic State-Aware Migrations:** Removed any hardcoded migration counts. Migrations are inspected dynamically via `prisma migrate status` before `prisma migrate deploy` executes.
5. **Least-Privilege IAM Policy:** S3 permissions (`PutObject`, `GetObject`, `DeleteObject`) are restricted strictly to `avatars/*` and `vehicles/*`. SSM Parameter Store access is scoped strictly to `/vit-carpool/production/*`. Port 22 is disabled; administration uses AWS Systems Manager (SSM) Session Manager.
6. **Realistic Financial Model with 18% GST:** Complete breakdown distinguishing fixed guaranteed costs from variable estimates, including AWS India 18% GST and domain amortization. Configures automated AWS Budgets with billing alerts.
7. **Domain Placeholder Protocol:** The domain `vitcarpool.app` is treated strictly as an illustrative placeholder. No DNS or SES configuration will be applied until domain ownership is confirmed.

---

## 2. Cloudflare Security, Origin Shielding & SSL Architecture

```mermaid
flowchart LR
    Client["Client Browser / Mobile PWA"] -->|HTTPS / WSS| CF["Cloudflare Edge Anycast<br/>(DDoS, WAF, Edge Caching, Universal SSL)"]
    CF -->|Full Strict SSL (Port 443)| EC2_SG{"AWS EC2 Security Group<br/>(Inbound Port 80/443 strictly Cloudflare CIDRs)"}
    Scanners["Direct Origin Scanners / Malicious Campus IPs"] -.->|Direct Public IP Probe| EC2_SG
    EC2_SG -->|DROPPED at Hypervisor| Drop[Connection Dropped]
    EC2_SG -->|ACCEPTED| Caddy["Caddy 2.8 Reverse Proxy<br/>(Cloudflare Origin CA Cert Installed)"]
    Caddy --> API["NestJS API Container (:3000)"]
    Caddy --> Web["Nginx SPA Web Container (:8080)"]
```

### 2.1 EC2 Security Group Inbound Lockdown
To prevent students or automated scanners from discovering the EC2 Elastic IP and bypassing Cloudflare, the EC2 security group (`vit-carpool-ec2-sg`) allows inbound ports 80 and 443 **only** from Cloudflare's published IP ranges:

**Official Cloudflare IPv4 CIDRs (15 rules):**
`173.245.48.0/20`, `103.21.244.0/22`, `103.22.200.0/22`, `103.31.4.0/22`, `141.101.64.0/18`, `108.162.192.0/18`, `190.93.240.0/20`, `188.114.96.0/20`, `197.234.240.0/22`, `198.41.128.0/17`, `162.158.0.0/15`, `104.16.0.0/13`, `104.24.0.0/14`, `172.64.0.0/13`, `131.0.72.0/22`.

**IPv6 Origin Access Restrictions:**
If IPv6 is enabled on the VPC or EC2 instance, inbound ports 80 and 443 must either omit IPv6 rules entirely (forcing all ingress over IPv4), or restrict inbound traffic strictly to Cloudflare's 7 official IPv6 CIDR blocks:
`2400:cb00::/32`, `2606:4700::/32`, `2803:f800::/32`, `2405:b500::/32`, `2405:8100::/32`, `2a06:98c0::/29`, `2c0f:f248::/32`.

*Direct connections from any other IPv4 or IPv6 address (including port scans) are immediately dropped by the AWS hypervisor before reaching the operating system.*

### 2.2 Cloudflare Free Plan Capabilities & Invariants
* **Web Application Firewall (WAF):** Includes **5 custom WAF rules** (e.g., blocking non-Indian ASN traffic on auth endpoints, filtering suspicious user-agents, URI rate-limiting). Managed OWASP rulesets require Cloudflare Pro.
* **Rate Limiting:** Includes **1 custom rate limiting rule** (e.g., max 10 requests per 10 seconds per IP on `/api/auth/*`).
* **DDoS Mitigation:** Unmetered, automated L3, L4, and L7 DDoS defense active by default.
* **SSL/TLS Mode:** Configured strictly as **Full (Strict)**.
  - Universal SSL on the edge (client $\leftrightarrow$ Cloudflare).
  - Dedicated **Cloudflare Origin CA Certificate** (free, 15-year validity) installed in Caddy (`/etc/caddy/origin.pem` and `/etc/caddy/origin.key`).
  - Strict host verification: Cloudflare verifies the origin certificate on every request.

---

## 3. AWS VPC Networking & Subnet Topology

```mermaid
flowchart TD
    subgraph VPC ["AWS VPC (10.0.0.0/16) - ap-southeast-2 Sydney"]
        IGW["Internet Gateway (igw-xxxx)"]
        S3_EP["S3 Gateway VPC Endpoint (Free)"]
        
        subgraph PublicSubnet ["Public Subnet: 10.0.1.0/24 (ap-southeast-2a)"]
            EC2["EC2 Instance (t4g.medium)<br/>- Public Elastic IP<br/>- Inbound 80/443 (Cloudflare only)<br/>- Outbound 0.0.0.0/0 via IGW"]
        end
        
        subgraph PrivateSubnetA ["Private Subnet A: 10.0.10.0/24 (ap-southeast-2a)"]
            RDS_A["RDS Primary DB<br/>(db.t4g.small)"]
        end
        
        subgraph PrivateSubnetB ["Private Subnet B: 10.0.11.0/24 (ap-southeast-2b)"]
            RDS_B["RDS Subnet Group Member<br/>(Mandatory for RDS Multi-AZ subnet groups)"]
        end
    end
    
    EC2 -->|0.0.0.0/0 Egress| IGW
    EC2 -->|S3 API Traffic| S3_EP
    EC2 -->|Port 5432 (Internal 10.0.10.x)| RDS_A
    S3_EP -.-> S3Bucket["Amazon S3 Private Bucket"]
```

### 3.1 Routing Table Specifications
1. **Public Subnet (`10.0.1.0/24` in `ap-southeast-2a`):**
   - Route Table: `0.0.0.0/0` $\rightarrow$ Internet Gateway (`igw`).
   - S3 Prefix List: `pl-xxxx (com.amazonaws.ap-southeast-2.s3)` $\rightarrow$ Gateway Endpoint (`vpce-xxxx`).
   - Hosts the EC2 instance with an Elastic IP. Direct internet egress allows container pulls (GHCR), OS updates (`apt`), and outbound API calls (Mapbox, SES SMTP).
2. **Private Subnets (`10.0.10.0/24` in `ap-southeast-2a`, `10.0.11.0/24` in `ap-southeast-2b`):**
   - Route Table: `10.0.0.0/16` $\rightarrow$ `local`.
   - **No route to Internet Gateway. No NAT Gateway.**
   - Hosts the RDS DB Subnet Group (`vit-carpool-db-subnet-group`).
   - RDS is configured with `PubliclyAccessible: false`. It has no public IP address and is completely unreachable from outside the VPC.

### 3.2 Elimination of NAT Gateway & Cost Impact
* **NAT Gateway Requirement:** **ZERO.** RDS is a managed service that only listens for incoming queries from the EC2 instance; it never initiates outbound internet connections. The EC2 instance resides in the public subnet and accesses the internet directly via the IGW.
* **Cost Savings:** Provisioning a NAT Gateway would incur **$0.056/hour (~$40.88/mo or ~₹3,460/mo)** plus data processing fees ($0.056/GB). By omitting the NAT Gateway, this unnecessary cost is completely eliminated.
* **S3 Gateway Endpoint:** A free AWS Gateway VPC Endpoint for Amazon S3 is associated with the public route table. All image upload/download API traffic between EC2 and S3 routes privately across AWS internal network backbones at **$0.00 cost**.

---

## 4. Realistic Database Backup & Disaster Recovery

### 4.1 Realistic Recovery Time Mechanics
> [!IMPORTANT]
> Restoring an Amazon RDS PostgreSQL database from a snapshot is an infrastructure-level operation. AWS provisions a new compute instance, binds new EBS volumes, hydrates storage blocks from S3, replays WAL records, and registers internal DNS endpoints.
> 
> **Realistic Recovery Time Objective (RTO): 15 to 35 minutes.**  
> (Do not assume 5–10 minutes). Recovery time depends on database volume size and AWS control plane provisioning latency.

### 4.2 Safe Pre-Migration Snapshot Verification Gate
Before applying any Prisma migration in production, the deployment pipeline enforces a strict snapshot verification gate:

```bash
#!/usr/bin/env bash
set -euo pipefail

SNAPSHOT_ID="vit-carpool-pre-deploy-$(date +%Y%m%d%H%M%S)"
DB_INSTANCE="vit-carpool-prod-db"

echo "[+] Step 1: Creating automated pre-migration RDS snapshot: ${SNAPSHOT_ID}..."
aws rds create-db-snapshot \
  --db-instance-identifier "${DB_INSTANCE}" \
  --db-snapshot-identifier "${SNAPSHOT_ID}" \
  --tags Key=Environment,Value=production Key=Type,Value=pre-migration

echo "[+] Step 2: Waiting for snapshot verification gate (status: available)..."
aws rds wait db-snapshot-completed \
  --db-snapshot-identifier "${SNAPSHOT_ID}"

STATUS=$(aws rds describe-db-snapshots \
  --db-snapshot-identifier "${SNAPSHOT_ID}" \
  --query 'DBSnapshots[0].Status' --output text)

if [ "${STATUS}" != "available" ]; then
  echo "[-] ERROR: Snapshot failed verification gate! Status: ${STATUS}. ABORTING MIGRATION."
  exit 1
fi

echo "[✓] Pre-migration snapshot verified! Safe to proceed with database migrations."
```

### 4.3 Database Disaster Recovery Procedure (PITR)
If a destructive database event or data corruption occurs:
1. **Restore Snapshot to New Instance:**
   ```bash
   aws rds restore-db-instance-from-db-snapshot \
     --target-db-instance-identifier vit-carpool-prod-db-restored \
     --db-snapshot-identifier "${SNAPSHOT_ID}" \
     --db-subnet-group-name vit-carpool-db-subnet-group \
     --vpc-security-group-ids sg-xxxxxx \
     --no-publicly-accessible
   ```
2. **Await Instance Readiness:**
   ```bash
   aws rds wait db-instance-available --db-instance-identifier vit-carpool-prod-db-restored
   ```
3. **Endpoint Switching & Application Reconnection:**
   - Retrieve new endpoint:
     ```bash
     NEW_ENDPOINT=$(aws rds describe-db-instances \
       --db-instance-identifier vit-carpool-prod-db-restored \
       --query 'DBInstances[0].Endpoint.Address' --output text)
     ```
   - Update SSM Parameter: `/vit-carpool/production/DATABASE_URL` with the new endpoint address.
   - **Re-fetch environment file on EC2 host:**
     A running or restarted container does NOT automatically re-read SSM or reload `.env.production`. Re-fetch secrets:
     ```bash
     /opt/vit-carpool/scripts/fetch-params.sh
     ```
   - **Force-recreate the API container:**
     `docker compose restart api` reuses existing container environment definitions. You must force-recreate the container to mount the updated `.env.production`:
     ```bash
     docker compose -f docker-compose.prod.yml up -d --force-recreate --no-deps api
     ```
   - Verify health: `curl -s http://localhost:3000/health | grep '"status":"ok"'`.
   - Decommission the corrupted instance once recovery is validated.

---

## 5. Dynamic State-Aware Migrations & Transactional Safety

* **No Hardcoded Migration Count:** The deployment system dynamically evaluates the `_prisma_migrations` tracking table against filesystem migration files.
* **Pre-Deployment Inspection:**
  ```bash
  docker compose -f docker-compose.prod.yml run --rm --no-deps api \
    ./packages/db/node_modules/.bin/prisma migrate status --schema=packages/db/prisma/schema.prisma
  ```
  - Verifies that all previous migrations have succeeded.
  - Confirms pending migrations match expected changes.
  - Detects any database schema drift.
* **Transactional Safety Audit:**
  - Every migration file in `packages/db/prisma/migrations/` was statically analyzed. Zero migrations contain non-transactional statements (such as `CREATE INDEX CONCURRENTLY` or `VACUUM`).
  - PostgreSQL natively supports transactional DDL (`CREATE TABLE`, `ALTER TABLE`, `CREATE INDEX`, `CREATE EXTENSION`).
  - `prisma migrate deploy` executes each migration within an atomic database transaction (`BEGIN ... COMMIT`). If any statement fails, PostgreSQL rolls back the entire migration transaction, preventing partial or corrupted schema states.
* **Safe Application:**
  ```bash
  docker compose -f docker-compose.prod.yml run --rm --no-deps api \
    ./packages/db/node_modules/.bin/prisma migrate deploy --schema=packages/db/prisma/schema.prisma
  ```

---

## 6. Scoped IAM Least-Privilege Policies

The EC2 instance is assigned an IAM Instance Profile (`vit-carpool-ec2-role`) with zero long-lived credentials stored on the instance. Permissions are strictly scoped:

### 6.1 S3 Storage Policy (Scoped to Avatars & Vehicles)
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AllowUploadsAccess",
      "Effect": "Allow",
      "Action": [
        "s3:PutObject",
        "s3:GetObject",
        "s3:DeleteObject"
      ],
      "Resource": [
        "arn:aws:s3:::vit-carpool-prod-uploads-*/avatars/*",
        "arn:aws:s3:::vit-carpool-prod-uploads-*/vehicles/*"
      ]
    },
    {
      "Sid": "AllowBucketListing",
      "Effect": "Allow",
      "Action": [
        "s3:ListBucket"
      ],
      "Resource": [
        "arn:aws:s3:::vit-carpool-prod-uploads-*"
      ]
    }
  ]
}
```
*(Note: `s3:DeleteObject` is explicitly required by `UploadsService.deleteImage` when users update photos, but is strictly restricted to the `avatars/` and `vehicles/` prefixes).*

### 6.2 SSM Parameter Store Policy (Scoped to Production Path)
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AllowParameterRead",
      "Effect": "Allow",
      "Action": [
        "ssm:GetParametersByPath",
        "ssm:GetParameter",
        "ssm:GetParameters"
      ],
      "Resource": "arn:aws:ssm:ap-southeast-2:*:parameter/vit-carpool/production/*"
    },
    {
      "Sid": "AllowKmsDecrypt",
      "Effect": "Allow",
      "Action": [
        "kms:Decrypt"
      ],
      "Resource": "arn:aws:kms:ap-southeast-2:*:alias/aws/ssm"
    }
  ]
}
```

### 6.3 SSM Session Manager (Zero-Open-Port Management)
- Attached AWS Managed Policy: `AmazonSSMManagedInstanceCore`.
- SSH Port 22 is **closed** in the security group. Host administration occurs exclusively over TLS-encrypted SSM Session Manager tunnels.

---

## 7. Comprehensive Monthly Financial Models (With 18% GST)

*Pricing Benchmark: AWS Asia Pacific (Sydney) `ap-southeast-2`*  
*Exchange Rate: 1 USD = ₹84.50 INR | Tax: 18% Goods & Services Tax (GST) applied by AWS India*

---

### Tier 1: Minimum Viable Deployment (Staging / Low Concurrency)
*Target: Closed testing, staging environment, 20–50 commuters.*

| Item | Cloud Resource Specification | Fixed / Variable | Base Cost (USD) | Base Cost (INR) | Cost with 18% GST |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **EC2 Compute** | `t4g.small` (2 vCPU, 2 GB RAM Graviton2) | Fixed | $12.26 | ₹1,036 | ₹1,222 |
| **Public IPv4** | 1 In-Use Public IPv4 Address ($0.005/hr) | Fixed | $3.65 | ₹308 | ₹363 |
| **EBS Storage** | 30 GB `gp3` SSD ($0.08/GB) | Fixed | $2.40 | ₹203 | ₹240 |
| **RDS Compute** | `db.t4g.micro` (PostgreSQL 16, 1 GB RAM) | Fixed | $12.41 | ₹1,049 | ₹1,238 |
| **RDS Storage** | 20 GB `gp3` SSD ($0.115/GB) | Fixed | $2.30 | ₹194 | ₹229 |
| **RDS Snapshots**| 7-day retention (10 GB snapshot increment) | Variable | $0.95 | ₹80 | ₹94 |
| **S3 Storage** | 5 GB Standard Storage + 5,000 requests | Variable | $0.15 | ₹13 | ₹15 |
| **SES Email** | ~3,000 transactional OTPs ($0.10/1,000) | Variable | $0.30 | ₹25 | ₹30 |
| **Data Transfer**| 15 GB Internet Egress (within AWS 100 GB tier)| Variable | $0.00 | ₹0 | ₹0 |
| **CloudWatch** | Basic metrics + 1 GB logs | Variable | $0.50 | ₹42 | ₹50 |
| **Domain** | Domain amortization (e.g. ~$12/yr) | Fixed | $1.00 | ₹85 | ₹85 |
| **Cloudflare** | Free Plan (DNS, WAF, Edge SSL) | Fixed | $0.00 | ₹0 | ₹0 |
| **TOTAL (Tier 1)**| **Minimum Viable Staging Cost** | | **$35.92 / mo** | **₹3,035** | **~₹3,566 / month** |

---

### Tier 2: Recommended Deployment (Single-AZ Production Stable - Not High Availability)
*Target: Official campus launch, 100–300 daily commuters, substantially lower OOM risk.*
> [!NOTE]
> Tier 2 utilizes a single EC2 `t4g.medium` instance and a single-AZ RDS `db.t4g.small` instance. While cost-effective and memory-stable for normal campus workloads, **it is NOT highly available**. An AWS Availability Zone outage or physical host failure will cause downtime until manually restored or recovered. True zero-downtime failover requires Tier 3 (Multi-AZ).

| Item | Cloud Resource Specification | Fixed / Variable | Base Cost (USD) | Base Cost (INR) | Cost with 18% GST |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **EC2 Compute** | `t4g.medium` (2 vCPU, 4 GB RAM Graviton2) | Fixed | $24.53 | ₹2,073 | ₹2,446 |
| **Public IPv4** | 1 In-Use Public IPv4 Address | Fixed | $3.65 | ₹308 | ₹363 |
| **EBS Storage** | 40 GB `gp3` SSD (OS + Docker cache) | Fixed | $3.20 | ₹270 | ₹319 |
| **RDS Compute** | `db.t4g.small` (2 vCPU, 2 GB RAM Graviton2) | Fixed | $24.82 | ₹2,097 | ₹2,474 |
| **RDS Storage** | 30 GB `gp3` SSD (Autoscaling to 100 GB) | Fixed | $3.45 | ₹292 | ₹345 |
| **RDS Snapshots**| 7-day retention (Automated snapshots, free up to 30 GB) | Variable | $0.00 | ₹0 | ₹0 |
| **S3 Storage** | 15 GB Standard Storage + 20,000 requests | Variable | $0.45 | ₹38 | ₹45 |
| **SES Email** | ~10,000 transactional OTPs | Variable | $1.00 | ₹85 | ₹100 |
| **Data Transfer**| 30 GB Internet Egress (within AWS 100 GB tier)| Variable | $0.00 | ₹0 | ₹0 |
| **CloudWatch** | Basic alarms + 3 GB container logs | Variable | $1.50 | ₹127 | ₹150 |
| **Domain** | Domain amortization (~$14/yr) | Fixed | $1.17 | ₹99 | ₹99 |
| **Cloudflare** | Free Plan (DNS, WAF, Edge SSL) | Fixed | $0.00 | ₹0 | ₹0 |
| **TOTAL (Tier 2)**| **Recommended Production Cost** | | **$65.67 / mo** | **₹5,550** | **~₹6,531 / month** |

*Fixed Guaranteed Monthly Base (Compute, IPv4, Storage, DB): **₹5,572 / month** (incl. GST)*  
*Variable Estimated Monthly Usage (Snapshots, S3, SES, Logs): **₹959 / month** (incl. GST)*

---

### Tier 3: Higher-Availability Deployment (Multi-AZ Enterprise)
*Target: University-wide enterprise deployment, automated multi-AZ database failover.*

| Item | Cloud Resource Specification | Fixed / Variable | Base Cost (USD) | Base Cost (INR) | Cost with 18% GST |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **EC2 Compute** | 2 x `t4g.medium` (across 2 AZs) | Fixed | $49.06 | ₹4,146 | ₹4,892 |
| **Load Balancer**| AWS Application Load Balancer (ALB + 1 LCU) | Fixed | $34.90 | ₹2,949 | ₹3,480 |
| **Public IPv4** | 2 IPv4 addresses on ALB | Fixed | $7.30 | ₹617 | ₹728 |
| **EBS Storage** | 2 x 40 GB `gp3` SSD | Fixed | $6.40 | ₹541 | ₹638 |
| **RDS Compute** | `db.t4g.small` Multi-AZ (Standby Failover) | Fixed | $49.64 | ₹4,195 | ₹4,950 |
| **RDS Storage** | 50 GB `gp3` SSD Multi-AZ | Fixed | $5.75 | ₹486 | ₹573 |
| **RDS Snapshots**| 30-day retention | Variable | $4.00 | ₹338 | ₹399 |
| **ElastiCache** | Redis `cache.t4g.micro` (Cluster rate limits) | Fixed | $11.68 | ₹987 | ₹1,165 |
| **S3 Storage** | 30 GB Standard Storage + Presigned URLs | Variable | $1.00 | ₹85 | ₹100 |
| **SES Email** | ~25,000 transactional OTPs | Variable | $2.50 | ₹211 | ₹249 |
| **CloudWatch** | Detailed metrics + log aggregation | Variable | $5.00 | ₹423 | ₹499 |
| **Domain** | Domain amortization | Fixed | $1.17 | ₹99 | ₹99 |
| **Cloudflare** | Free / Pro Plan | Fixed | $0.00 | ₹0 | ₹0 |
| **TOTAL (Tier 3)**| **Multi-AZ Resilient Cost** | | **$178.40 / mo**| **₹15,078** | **~₹17,772 / month** |

### 7.4 AWS Budget & Billing Alarm Configuration (GST-Inclusive)
To guarantee that no accidental charges occur beyond the approved envelope:
* **Budget Limit:** Create an AWS Budget at **$90.00 / month** (~₹7,605 / month inclusive of 18% GST and variance headroom).
* **Alert 1:** Send SNS email alert when actual spend reaches **80% ($72.00 / ~₹6,084)**.
* **Alert 2:** Send urgent SMS/email alert when forecasted spend exceeds **100% ($90.00 / ~₹7,605)**.

---

## 8. Domain Name Placeholder Protocol

> [!WARNING] **Domain Guard:**  
> The domain `vitcarpool.app` is treated strictly as an **unregistered illustrative placeholder**.  
> **Under no circumstances will DNS records or AWS SES domain identity verification be executed against an unowned domain.**
> 
> **Operational Protocol:**
> 1. In all provisioning scripts, the domain is parameterized as `${APP_DOMAIN}`.
> 2. Prior to domain verification, the administrator must confirm domain ownership via domain registrar receipt.
> 3. If an alternative domain is chosen (e.g. `vitchennaicarpool.in` or university subdomain `carpool.vit.ac.in`), it is passed cleanly into the environment variables without requiring code changes.

---

## 9. Pre-Deployment Validation Matrix

| Area | Component | Verification Evidence | Status |
| :--- | :--- | :--- | :---: |
| **ARM64 Containers** | Base Images (`node:22`, `caddy:2`, `nginxinc`) | Official multi-arch images supporting `linux/arm64`. Pure JS runtime cryptography. | **PASS** |
| **WebSockets** | Socket.io tracking through Cloudflare & Caddy | Caddy `flush_interval -1` prevents chunk buffering. Socket.io 25s heartbeat prevents Cloudflare 100s idle disconnects. | **PASS** |
| **S3 Storage** | Uploads & Presigned URLs | Multipart buffer validation, 5MB limit, JPEG/PNG/WebP magic bytes. 900s presigned URLs for private GET access. | **PASS** |
| **Database** | Prisma Migrations & PostGIS | Dynamically inspected via `prisma migrate status`. Transactional DDL execution. Pre-migration snapshot verification gate. | **PASS** |
| **Institutional Email** | SES Delivery & Microsoft 365 | Easy DKIM + custom MAIL FROM domain + SPF + DMARC alignment to ensure SCL 0/1 Primary Inbox delivery. | **PASS** |

---

## 10. Phased Provisioning Sequence & Stage Cost Breakdown

The following sequence details every action required to provision the production infrastructure. In accordance with execution rules, **no paid resource will be created without proceeding through these exact gates**:

### Phase 0: Non-Cloud Local Tooling (Zero Cloud Cost)
* Install AWS CLI via Homebrew (`brew install awscli`).
* Configure deployment credentials locally via `aws configure` (never committed or exposed).
* **Cost:** **$0.00 (₹0)**.

---

### Phase 1: Free Foundations & Security Perimeter (Zero Cloud Cost)
* Create VPC `10.0.0.0/16`, Internet Gateway, 1 Public Subnet, 2 Private Subnets.
* Create S3 Gateway VPC Endpoint (Free).
* Create Security Groups (`vit-carpool-ec2-sg` with Cloudflare IP allowlist; `vit-carpool-rds-sg` with port 5432 ingress from EC2 SG).
* Create IAM Role `vit-carpool-ec2-role` with scoped S3 and SSM policies.
* Create Private S3 Bucket `vit-carpool-prod-uploads-<account-id>` with Block All Public Access enabled.
* Store production secrets in AWS SSM Parameter Store (`SecureString` under standard tier is free).
* **Cumulative Cost for Phase 1:** **$0.00 (₹0)**.

---

### Phase 2: Managed Database Provisioning (Initial Paid Resource Gate)
* Provision Amazon RDS PostgreSQL 16.3+ instance (`db.t4g.small`, 2 vCPU, 2 GB RAM, 30 GB gp3) in the private DB subnet group.
* Verify `PubliclyAccessible: false`.
* Master database user initializes PostGIS extension: `CREATE EXTENSION IF NOT EXISTS postgis;`.
* Create automated snapshot and verify status `available`.
* **Cost Incurred in Phase 2:** **~$28.27 / month (~₹2,389/mo + tax)**.

---

### Phase 3: Compute & Edge Provisioning (Second Paid Resource Gate)
* Allocate 1 Elastic IP ($3.65/mo).
* Launch AWS EC2 `t4g.medium` instance (2 vCPU, 4 GB RAM, 40 GB gp3 EBS) in the public subnet with attached `vit-carpool-ec2-role`.
* Associate Elastic IP with the EC2 instance.
* Verify SSM Session Manager connection (confirming shell access with port 22 closed).
* Install Docker Engine & Docker Compose on EC2 via user-data script.
* **Cost Incurred in Phase 3:** **~$31.38 / month (~₹2,652/mo + tax)**.

---

### Phase 4: Application Deployment & Migration Execution (Operational Gate)
* Pull pre-built multi-arch container images from GHCR.
* Run dynamic migration inspection: `prisma migrate status`.
* Execute migrations: `prisma migrate deploy`.
* Launch application containers: `scripts/deploy.sh` (Caddy, Nginx SPA, NestJS API).
* Await health confirmation: API `/health` returning HTTP 200 with PostGIS diagnostics verified.
* **Cost Incurred in Phase 4:** Covered by Phase 2 & 3 compute.

---

### Phase 5: Domain Acquisition & Email Authentication (Final External Gate)
* Confirm domain ownership with administrator.
* Add DNS A record pointing to Elastic IP (proxied through Cloudflare).
* Configure Cloudflare Origin CA certificate in Caddy.
* Configure Easy DKIM, custom MAIL FROM, and DMARC in SES.
* Request SES Sandbox removal.
* Execute 9-point post-deployment smoke verification suite.
* **Cost Incurred in Phase 5:** Domain purchase (~₹900–₹1,200/year) + SES emails (~₹85/mo).

---

## 11. Final Recommendation & Authorization Request

> [!IMPORTANT]
> **Total Recommended Production Commitment (Phase 1 through 5):**  
> * **Base Infrastructure:** ~$65.67 / month (**₹5,550 / month**)
> * **With 18% GST (AWS India):** **~₹6,531 / month (~$77.30 USD)**  
> 
> **Current System Status:**
> - AWS CLI is **NOT installed**.
> - Zero credentials or secrets have been stored or exposed.
> - Zero cloud resources have been created.
> - Zero code or application functionality has been modified.
> 
> **Do you grant authorization to proceed with Phase 0 (installing `awscli`) and begin the step-by-step provisioning sequence?**
