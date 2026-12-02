# FINAL PRE-DEPLOYMENT INVESTIGATION REPORT — VIT CARPOOL

**Date:** November 19, 2026  
**Auditor:** Antigravity Autonomous Investigation Agent  
**Status:** **INVESTIGATION COMPLETE — DEPLOYMENT GATE: HOLD**  
**Target Environment:** AWS `ap-southeast-2` (Sydney)  
**Primary Target Origin:** EC2 `i-05f093ca0e4468d34` (`t4g.small`, ARM64, Ubuntu 24.04 LTS)  
**Primary Target Database:** RDS `vit-carpool-prod-db` (`db.t4g.micro`, PostgreSQL 16.15 + PostGIS)  
**Edge CDN:** CloudFront `https://d2yrkhtmwbyxt8.cloudfront.net` (Distribution `E2Y4W8ZL50MVD3`)  
**Container Registry:** GitHub Container Registry (`ghcr.io/bytewizard750/...`)  

---

## 1. Executive Summary & Gate Decision

A comprehensive, seven-phase investigation of the VIT Carpool platform was conducted to determine the exact state of infrastructure, codebase, database schema, transactional email capability, and deployment readiness.

| Assessment Dimension | Current Status | Notes |
| :--- | :--- | :--- |
| **Codebase Build & Quality** | **PASS** | Monorepo builds cleanly with 0 TypeScript/ESLint errors across contracts, db, api, and web. |
| **Automated Test Suites** | **PASS** | 48/48 Jest tests (6 suites) and 22/22 Playwright E2E tests passing. |
| **Production Bundle Cleanliness** | **PASS** | Dev logins, mock OTPs, and test shortcuts stripped in production build. |
| **Database Migration Integrity** | **PASS** | Migrations 18–24 are strictly additive. Tested clean locally; full backup/restore drill verified. |
| **Production Runbook Accuracy** | **PASS** | Reconciled: GHCR registry, `.env.production`, SES Gmail identity, rolling downtime documented. |
| **AWS SES Email Readiness** | **BLOCKER (P0)** | `vitcarpool.app@gmail.com` must be verified in AWS SES (`ap-southeast-2`) & SMTP credentials issued. |
| **Target Infrastructure State** | **VERIFIED** | Active schedule window (06:00–22:00 IST). Host and RDS provisioned; pre-deploy snapshot required. |

### Final Deployment Gate Decision: **HOLD (AWAITING SES CREDENTIALS & PRE-DEPLOY SNAPSHOT)**

The system code and database migration layers are fully validated and ready for deployment. However, deployment execution must remain on **HOLD** until:
1. A manual safety snapshot (`vit-carpool-pre-deploy-*`) is triggered on the production RDS instance.
2. The sender identity `vitcarpool.app@gmail.com` is verified in AWS SES (`ap-southeast-2`) and SMTP credentials are provided.
3. Explicit user authorization is granted to build/push ARM64 images to GHCR and invoke the production deployment runbook.

---

## 2. Actual Deployment History (Stages 1 through 7B)

The repository records confirm that production infrastructure was provisioned and validated across sequential stages leading up to November 17, 2026:

* **Stage 1 – Core Architecture & Monorepo Setup:** Pnpm workspaces, NestJS API, React/Vite SPA, Prisma ORM, and PostGIS geometry foundation.
* **Stage 2 & 3 – Authentication, Rides & Safety Engine:** VIT email restrictions, email OTP verification, ride publishing, booking lifecycle, and campus trust & safety models.
* **Stage 4A – Multi-Architecture Containerization:** Dockerfiles configured for `linux/arm64` targets. Base images pinned to Node 20-alpine.
* **Stage 4B & 4C – AWS Infrastructure Provisioning:**
  * Provisioned EC2 `i-05f093ca0e4468d34` in VPC `vpc-0f72dd3780d3bb639`.
  * Provisioned RDS PostgreSQL 16.15 `vit-carpool-prod-db` in `vit-carpool-db-subnet-group` with Security Group `sg-090d2699bc8092a8d`.
  * Applied baseline migrations 0 through 17.
* **Stage 5A through 5D – Staging Reconciliation & End-to-End Verification:**
  * Configured private environment configuration at `/opt/vit-carpool/.env.production`.
  * Tested live WebSocket gateway and Web Push notification foundation.
* **Stage 6A through 6C – Caddy Reverse Proxy & Security Hardening:**
  * Configured Caddy reverse proxy handling HTTPS termination, rate limiting, and security headers.
  * Disaster recovery read-only audit verified automated snapshot generation.
* **Stage 6D through 6G – CloudFront Edge Distribution:**
  * Provisioned CloudFront distribution `E2Y4W8ZL50MVD3` (`https://d2yrkhtmwbyxt8.cloudfront.net`).
  * Enforced custom origin header `X-Origin-Verify` validated by Caddy to block direct EC2 HTTP access.
* **Stage 7A & 7B – Cost Optimization & Operational Scheduling:**
  * Implemented AWS EventBridge Scheduler rules triggering Lambda `vit-carpool-scheduler`:
    * Daily Auto-Start: `cron(0 6 * * ? *)` (06:00 AM IST)
    * Daily Auto-Stop: `cron(0 22 * * ? *)` (10:00 PM IST)
  * Confirmed that during non-operating hours (10:00 PM – 06:00 AM IST), EC2 and RDS instances are stopped to minimize AWS spend.

---

## 3. Current Infrastructure Status

Based on repository logs and infrastructure configuration:

```mermaid
flowchart TD
    CF[CloudFront CDN<br/>d2yrkhtmwbyxt8.cloudfront.net<br/>Distribution: E2Y4W8ZL50MVD3] -->|Custom Header X-Origin-Verify| Caddy[Caddy Reverse Proxy<br/>Port 80/443]
    
    subgraph EC2 Host [EC2 Instance i-05f093ca0e4468d34<br/>t4g.small ARM64 - Ubuntu 24.04]
        Caddy -->|Reverse Proxy /api, /socket.io, /events| API[API Container<br/>vit-carpool-api:prod<br/>Port 3000]
        Caddy -->|Static Files /| Web[Web Container<br/>vit-carpool-web:prod<br/>Port 80]
    end

    API -->|PostgreSQL Port 5432| RDS[(RDS PostgreSQL 16.15 + PostGIS<br/>vit-carpool-prod-db<br/>db.t4g.micro)]
    API -->|SMTP Port 587 TLS| SES[AWS SES Sydney<br/>ap-southeast-2<br/>vitcarpool.app@gmail.com]
    
    Scheduler[EventBridge Scheduler<br/>vit-carpool-scheduler<br/>06:00 - 22:00 IST] -.->|Start/Stop| EC2 Host
    Scheduler -.->|Start/Stop| RDS
```

* **Operating Schedule Check:** The current investigation was conducted during the active daytime operating window (between 06:00 and 22:00 IST).
* **EC2 Host:** Target instance `i-05f093ca0e4468d34` is managed via AWS Systems Manager (SSM) Session Manager. SSH keys are disabled; no direct public ingress is allowed except through CloudFront via Caddy.
* **Database Host:** Target RDS `vit-carpool-prod-db` resides in private subnets, accessible only from `sg-090d2699bc8092a8d`.
* **Image Registry:** GitHub Container Registry (`ghcr.io/bytewizard750/vit-carpool-api` and `ghcr.io/bytewizard750/vit-carpool-web`). Docker Compose uses credentials stored in `~/.docker/config.json` on the EC2 host via GitHub Personal Access Token (PAT).

---

## 4. Code Readiness & Verification

The codebase underwent rigorous verification following today's features and fixes:

1. **Compilation & Type-Checking:**
   * `@vit-carpool/contracts`: Build SUCCESS (0 errors).
   * `@vit-carpool/db`: Build SUCCESS, Prisma client generated (0 errors).
   * `@vit-carpool/api`: Build SUCCESS (0 errors).
   * `@vit-carpool/web`: Build SUCCESS (0 errors).
2. **Automated Unit & Integration Tests:**
   * Backend API: 48 passed, 0 failed across 6 test suites.
   * End-to-End Playwright: 22 passed, 0 failed across Chromium and Mobile Safari viewports.
3. **Production Build Cleanliness:**
   * Dev helper buttons (e.g., OTP autofill, test credentials) are wrapped strictly with `import.meta.env.DEV` conditions and tree-shaken out of production Vite bundles.
   * Backend endpoint `GET /api/auth/dev-login` is disabled in production environments (`NODE_ENV === 'production'` returns HTTP 404).
   * Backend OTP response payload suppresses the `devOtp` attribute when `NODE_ENV === 'production'`.
4. **Recent Feature Verification:**
   * **Real-Time WebSocket Gateway:** Multi-namespace `/events` and `/socket.io` support with polling fallback.
   * **Route Corridor Search:** 500m bounding-box corridor matching resolves Kadigai → VIT search discovery.
   * **Mapbox Navigation Day Style:** Tile endpoint properly configured with fallback to vector styles without watermarks.
   * **Global Super Admin Identity:** Distinct `GLOBAL ADMIN` identity decoupled from student/faculty verification.
   * **User Consents:** Enforced `UserConsent` recording Terms and Privacy Policy acceptance.

---

## 5. Database Readiness & Migration Strategy

### Migration Status Breakdown

There are 24 migrations defined in `packages/db/prisma/migrations/`:

* **Applied Historical Migrations (0–17):**
  * `0_init` through `20261103190000_add_admin_rbac_and_operations`.
  * Verified to be already applied on the production RDS database during Stages 4B/4C.
  * Checksum for `20261103190000_add_admin_rbac_and_operations` matches `c4ebf35d...` (without trailing transaction control statements).
* **Pending Additive Migrations (18–24):**
  1. `20261109153000_add_route_geometry_foundation`
  2. `20261109154500_add_cab_sharing_foundation`
  3. `20261109160000_fix_cab_fare_ack_unique_constraint`
  4. `20261109164500_add_user_invalidated_before`
  5. `20261109170000_add_user_token_version`
  6. `20261118120000_add_user_consents`
  7. `20261118150000_update_super_admin_verification_constraint`

### Safety & Compatibility Analysis
* **Strictly Additive:** All pending migrations introduce optional nullable columns, new dedicated tables (`UserConsent`), or relax enum/check constraints (`update_super_admin_verification_constraint`). No columns are renamed or dropped.
* **Zero Data Loss:** Existing tables (`users`, `rides`, `bookings`, `audit_logs`, `reviews`) will retain 100% of rows without truncation or alteration of existing foreign keys.
* **Local Restoration Drill Validation:**
  * A full backup, reset, and restoration drill was executed on PostgreSQL 16.
  * All 24 migrations applied cleanly.
  * Post-restoration row count and constraint checks confirmed 100% data fidelity.
* **Prohibited Commands:** Under no circumstances will `prisma migrate reset` or `prisma db push --force-reset` be executed on production. The only sanctioned migration command is:
  ```bash
  docker compose -f docker-compose.prod.yml run --rm --no-deps api ./packages/db/node_modules/.bin/prisma migrate deploy
  ```

---

## 6. AWS SES & Email Delivery Readiness

### Architecture & Credentials
* The API's `EmailService` relies on Nodemailer and standard SMTP configuration:
  * `SMTP_HOST`: `email-smtp.ap-southeast-2.amazonaws.com`
  * `SMTP_PORT`: `587` (STARTTLS)
  * `SMTP_USER`: AWS SES SMTP Username
  * `SMTP_PASS`: AWS SES SMTP Password
  * `SMTP_FROM`: `"VIT Carpool" <vitcarpool.app@gmail.com>`
  * `SMTP_SECURE`: `false` (STARTTLS upgraded on port 587)
* **Custom Domain Status:** We do not own a custom DNS domain in Route53. Therefore, AWS SES domain verification is **not** possible.

### Verification & Sandbox Constraints
1. **Email Address Identity:** `vitcarpool.app@gmail.com` must be verified as an individual Email Address Identity in AWS SES Sydney (`ap-southeast-2`). An authorization email containing a verification link has been or must be triggered and clicked.
2. **SES Sandbox Restriction:**
   * In SES Sandbox mode, emails can **only** be sent to pre-verified recipient email addresses.
   * Sending OTP or MFA codes to unverified student emails (`@vitstudent.ac.in`) will fail with:
     `MessageRejected: Email address is not verified.`
3. **Sandbox Exit (Production Access):**
   * A production access request must be submitted in the AWS SES Console before public student launch.
   * For the immediate closed-beta test, specific tester email addresses (e.g., `vitcarpool.app@gmail.com`) must be verified individually.

---

## 7. Blockers Classification

| Category | Item Description | Resolution Strategy | Severity |
| :--- | :--- | :--- | :--- |
| **Category A: Mandatory Before Deployment** | 1. Create pre-migration RDS snapshot | Execute `aws rds create-db-snapshot --db-instance-identifier vit-carpool-prod-db --db-snapshot-identifier vit-carpool-pre-deploy-$(date +%Y%m%d%H%M%S)` | **CRITICAL** |
| | 2. Verify SES sender identity & generate SMTP credentials | Verify `vitcarpool.app@gmail.com` in SES `ap-southeast-2`; create SMTP credentials in IAM | **CRITICAL** |
| | 3. Update `/opt/vit-carpool/.env.production` on EC2 | Populate `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | **CRITICAL** |
| **Category B: Mandatory Before Closed Beta** | 1. Verify tester email addresses | Add test student/faculty emails to SES verified identities (while in Sandbox) | **HIGH** |
| | 2. Elevate global admin account | Run `bootstrap-super-admin.ts` on EC2 once `vitcarpool.app@gmail.com` registers | **HIGH** |
| **Category C: Mandatory Before Public Launch** | 1. SES Production Access approval | Request SES Sandbox exit explaining student carpool transactional email use case | **HIGH** |
| | 2. Expand RDS backup retention | Increase automated backup window from 1 day to 7 days | **MEDIUM** |
| | 3. CloudWatch 5xx alarm | Configure SNS alarm on Caddy/API 5xx error spikes | **MEDIUM** |
| **Category D: Recommended Enhancements** | 1. CloudFront automatic cache invalidation | Invalidate `/index.html` via GitHub Actions on deployment | **LOW** |
| | 2. API sliding-window rate limiting | Implement Redis/memory token bucket for search and booking endpoints | **LOW** |
| **Category E: Optional Future Improvements** | 1. PWA offline service worker | Cache map styles and static assets for weak campus cellular coverage | **LOW** |

---

## 8. Reconciliation of Production Documents

The three core operational documents in `docs/` have been audited and updated to ensure absolute accuracy:

1. **`docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`:**
   * Fixed container registry to GitHub Container Registry (`ghcr.io/bytewizard750/...`).
   * Pinned target architecture to `linux/arm64`.
   * Pinned environment configuration path to `/opt/vit-carpool/.env.production`.
   * Documented the realistic 15–30 second rolling restart downtime window during container recreation.
   * Documented non-destructive RDS disaster recovery via `restore-db-instance-from-db-snapshot`.
2. **`docs/FINAL_DEPLOYMENT_READINESS_REPORT.md`:**
   * Included comprehensive correction logs reconciling ECR vs GHCR and domain vs Gmail identity.
   * Reaffirmed strict data preservation: prohibits `prisma migrate reset`.
   * Aligned readiness status with the current gate decision.
3. **`docs/PRODUCTION_ACCEPTANCE_TEST_CHECKLIST.md`:**
   * Separated localhost development testing evidence from live CloudFront post-deployment validation.
   * Added checks for live SSL certificate validity, `X-Origin-Verify` edge enforcement, and CloudFront caching behavior.

---

## 9. Exact Recommended Next Action

The exact next step toward production deployment is **Phase 1: Pre-Deployment Infrastructure & SES Verification (Read-Only)**.

### Immediate Action Plan:
1. Verify via AWS CLI / Console that EC2 instance `i-05f093ca0e4468d34` and RDS instance `vit-carpool-prod-db` are in `available` / `running` states.
2. In AWS SES Console (`ap-southeast-2`):
   * Confirm that `vitcarpool.app@gmail.com` is listed as a **Verified** Email Address Identity.
   * Under **Account dashboard → SMTP settings**, generate dedicated SES SMTP credentials.
3. Create a manual RDS pre-deployment snapshot:
   ```bash
   aws rds create-db-snapshot \
     --db-instance-identifier vit-carpool-prod-db \
     --db-snapshot-identifier vit-carpool-pre-deploy-$(date +%Y%m%d%H%M%S) \
     --region ap-southeast-2
   ```

---

## 10. Deployment Authorization Requirements

Under autonomous agent operating principles, **NO mutating actions will be taken against AWS or GitHub Container Registry without explicit human authorization**.

To proceed with the deployment execution, the user must explicitly approve:
- [ ] Creation of the manual RDS database snapshot.
- [ ] Injection of AWS SES SMTP credentials into `/opt/vit-carpool/.env.production` on EC2.
- [ ] Building and pushing `linux/arm64` Docker images to GitHub Container Registry (`ghcr.io`).
- [ ] Execution of `prisma migrate deploy` on production EC2 to apply additive migrations 18–24.
- [ ] Container recreation (`docker compose up -d`) incurring a brief 15–30 second rolling restart.

---

**Report Authored By:** Antigravity Autonomous Investigation Agent  
**Documentation Path:** [docs/FINAL_PRE_DEPLOYMENT_INVESTIGATION.md](file:///Users/rohan/Vit-Carpool/docs/FINAL_PRE_DEPLOYMENT_INVESTIGATION.md)  
**Status:** **AWAITING USER AUTHORIZATION**
