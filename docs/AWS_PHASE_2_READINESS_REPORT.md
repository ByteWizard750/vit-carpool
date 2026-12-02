# AWS Phase 2: EC2 Compute Implementation Readiness Report
**Project:** VIT Chennai Carpool  
**Target AWS Account:** `575936991768`  
**Target Region:** `ap-southeast-2` (Sydney)  
**Target Subnet:** `subnet-08a7e60d40dd0764a` (`10.0.1.0/24`, `ap-southeast-2a`, Public)  
**Target Security Group:** `sg-0fbc32efb35b4b5ba` (`vit-carpool-ec2-sg`)  
**Target IAM Instance Profile:** `VITCarpoolEC2InstanceProfile`  
**Document Status:** Independent Comprehensive Readiness Audit & Verdict

---

## 1. Executive Readiness Verdict

> [!IMPORTANT]
> ### FINAL VERDICT: **NOT READY FOR LIVE PROVISIONING**
> *(Architecture & Planning: **100% READY** | External Dependencies & Secret Seeding: **PENDING**)*

While the Phase 2 compute architecture, security threat model, and cost estimates are completely designed, validated, and aligned with Phase 1 networking, **live provisioning of the EC2 instance must NOT be executed yet**.

Launching the EC2 compute instance immediately would result in container initialization failure, application crash loops, and unnecessary promotional credit burn due to four unresolved external blockers:
1. **Container Images Not Published to GHCR:** Docker images for `apps/api` and `apps/web` have not yet been built for ARM64 and pushed to `ghcr.io/bytewizard750/*`. Cloud-init would fail at `docker compose pull`.
2. **SSM Parameter Store Not Seeded:** Production parameters under `/vit-carpool/production/*` (including `DATABASE_URL`, `JWT_ACCESS_SECRET`, `MAPBOX_ACCESS_TOKEN`) have not yet been populated in AWS Systems Manager.
3. **Database (Phase 3) Not Yet Provisioned:** The NestJS API container requires an active PostgreSQL database connection on startup to perform schema verification. Launching EC2 prior to RDS will leave the backend unhealthy.
4. **Domain Ownership Unconfirmed:** The illustrative domain `vitcarpool.app` is not registered. Declaring production status or issuing public TLS certificates is impossible without an authoritative domain or Cloudflare Tunnel.

---

## 2. Multi-Dimensional Readiness Audit

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                       PHASE 2 COMPREHENSIVE READINESS                       │
├─────────────────────────────────────────────────┬───────────┬───────────────┤
│ Evaluation Dimension                            │ Readiness │ Status        │
├─────────────────────────────────────────────────┼───────────┼───────────────┤
│ 1. AWS VPC & Subnet Compatibility (Phase 1)     │ 100%      │ PASS [✓]      │
│ 2. Security Groups & Port 22 Closure            │ 100%      │ PASS [✓]      │
│ 3. IAM Deployer Role Permissions (`RunInstances`)│ 100%     │ PASS [✓]      │
│ 4. IAM Runtime Role & SSM Instance Profile      │ 100%      │ PASS [✓]      │
│ 5. S3 Gateway Endpoint & Upload Storage Policy  │ 100%      │ PASS [✓]      │
│ 6. Cent-Accurate Financial Modeling & GST       │ 100%      │ PASS [✓]      │
│ 7. Docker Multi-Stage Dockerfiles (ARM64)       │ 100%      │ PASS [✓]      │
│ 8. Reverse Proxy (Caddyfile) & WebSocket Routing│ 100%      │ PASS [✓]      │
│ 9. GHCR Container Registry Image Availability   │ 0%        │ BLOCKED [✗]   │
│ 10. SSM Parameter Store Production Secret Seed   │ 0%        │ BLOCKED [✗]   │
│ 11. Target Database Availability (Phase 3 RDS)  │ 0%        │ BLOCKED [✗]   │
│ 12. Authoritative Domain & HTTPS Termination    │ 0%        │ BLOCKED [✗]   │
│ 13. Amazon SES Email OTP Identity Verification  │ 0%        │ BLOCKED [✗]   │
└─────────────────────────────────────────────────┴───────────┴───────────────┘
```

---

## 3. Detailed Audit of Prerequisites

### 3.1 Infrastructure & IAM Readiness (100% Ready)
- **VPC & Subnet:** `vpc-064578b7e6efa8f6c` and public subnet `subnet-08a7e60d40dd0764a` are verified and active in Sydney.
- **Security Groups:** `sg-0fbc32efb35b4b5ba` restricts inbound traffic strictly to Cloudflare IPv4 CIDRs. Port 22 is completely closed.
- **IAM Deployer Role:** `VITCarpoolDeployerRole` has pre-validated permissions for `ec2:RunInstances` (scoped to `RequestTag/Project = vit-carpool`) and `iam:PassRole` for `VITCarpoolEC2RuntimeRole`.
- **IAM Runtime Role:** `VITCarpoolEC2RuntimeRole` is bound to `VITCarpoolEC2InstanceProfile` with `AmazonSSMManagedInstanceCore`, scoped S3 access, and scoped SSM parameter read access.

### 3.2 Software & Containerization Readiness (Partially Ready)
- **Dockerfiles:**
  - [`apps/api/Dockerfile`](file:///Users/rohan/Vit-Carpool/apps/api/Dockerfile): Complete multi-stage build, optimized for ARM64 Graviton2, unprivileged `USER node`.
  - [`apps/web/Dockerfile`](file:///Users/rohan/Vit-Carpool/apps/web/Dockerfile): Complete multi-stage build, Nginx unprivileged Alpine, SPA fallback routing.
  - [`docker-compose.prod.yml`](file:///Users/rohan/Vit-Carpool/docker-compose.prod.yml): Hardened compose definition with health checks and log rotation.
- **BLOCKER:** Neither `ghcr.io/bytewizard750/vit-carpool-api:latest` nor `ghcr.io/bytewizard750/vit-carpool-web:latest` has been built and pushed to GitHub Packages.

### 3.3 Secrets & Environment Readiness (Blocked)
- **BLOCKER:** AWS Systems Manager Parameter Store does not yet contain the production parameters:
  - `/vit-carpool/production/DATABASE_URL` (Missing)
  - `/vit-carpool/production/JWT_ACCESS_SECRET` (Missing)
  - `/vit-carpool/production/JWT_REFRESH_SECRET` (Missing)
  - `/vit-carpool/production/MAPBOX_ACCESS_TOKEN` (Missing)
  - `/vit-carpool/production/APP_DOMAIN` (Missing)
  - `/vit-carpool/production/CORS_ORIGIN` (Missing)

### 3.4 Domain & Public Networking Readiness (Blocked)
- **BLOCKER:** The domain `vitcarpool.app` is an unregistered illustrative placeholder.
- **BLOCKER:** Amazon SES identity for `vitcarpool.app` cannot be verified until domain ownership is proven.
- **Operational Rule:** Production readiness CANNOT be claimed without an owned domain, active SSL, and working transactional email delivery.

---

## 4. Financial & Risk Analysis: Why Provisioning Now is Premature

1. **Credit Waste (\$1.10 / Day):** Launching an idle `t4g.medium` instance today costs **\$33.02 / month (~₹2,790 / mo base)**. If the instance is provisioned before the database and images are ready, it will sit in a degraded state burning ~$1.10/day of promotional credits without serving a single commuter.
2. **Cloud-Init Boot Failure:** Without GHCR images, Docker Compose will fail on instance startup. Debugging cloud-init on a broken instance consumes engineering time and clutters logs.
3. **Database Prerequisite Inversion:** Launching compute before the database creates an architectural dependency inversion. The backend container requires a valid `DATABASE_URL` on boot to run Prisma migrations (`prisma migrate deploy`).

---

## 5. Recommended Sequential Deployment Roadmap

To achieve an error-free production launch without credit waste, the following sequence must be followed:

```mermaid
flowchart TD
    Step1["Phase 1: Networking & VPC\n(COMPLETED & VERIFIED)"] --> Step2["Step 2A: Build & Publish ARM64 Images to GHCR\n(api & web)"]
    Step2 --> Step3["Step 2B: Seed AWS SSM Parameter Store\n(/vit-carpool/production/*)"]
    Step3 --> Step4["Phase 3: RDS Database Provisioning\n(Private PostgreSQL 16 in Subnet Group)"]
    Step4 --> Step5["Phase 2: Launch EC2 Compute Instance\n(Cloud-Init Auto-Bootstrap)"]
    Step5 --> Step6["Phase 4: Domain, Cloudflare & SES Verification\n(HTTPS Edge & Verified OTPs)"]
    Step6 --> Step7["Full-Stack Production Release\n(READY FOR CAMPUS TRAFFIC)"]

    style Step1 fill:#22c55e,stroke:#15803d,color:#fff
    style Step2 fill:#3b82f6,stroke:#1d4ed8,color:#fff
    style Step3 fill:#3b82f6,stroke:#1d4ed8,color:#fff
    style Step4 fill:#f59e0b,stroke:#b45309,color:#fff
    style Step5 fill:#e2e8f0,stroke:#64748b,color:#000
    style Step6 fill:#e2e8f0,stroke:#64748b,color:#000
    style Step7 fill:#e2e8f0,stroke:#64748b,color:#000
```

### Action Items for the User

1. **GitHub Actions / GHCR:** Trigger multi-arch container builds for `@vit-carpool/api` and `@vit-carpool/web` targeting `ghcr.io/bytewizard750/*`.
2. **Domain Decision:** Determine whether the platform will use:
   - A purchased custom domain (e.g. `vitcarpool.in`).
   - A university subdomain (e.g. `carpool.vit.ac.in`).
   - A Cloudflare Tunnel on a developer test domain.
3. **Approve Phase 3 Database Planning:** Provision the private RDS database instance first so the EC2 instance has an active database endpoint upon launch.

---

## 6. Final Sign-Off & Recommendation

* **Compute Architecture Specification:** **APPROVED [✓]**
* **Security & Threat Model:** **APPROVED [✓]**
* **Cost & Financial Estimates:** **APPROVED [✓]**
* **Live EC2 Resource Provisioning:** **HOLD / NOT READY [✗]**

**STOP GATE ACTIVE:** Awaiting explicit user direction on container image publishing and database sequencing.

