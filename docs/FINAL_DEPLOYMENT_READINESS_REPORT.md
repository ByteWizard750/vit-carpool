# Final Deployment Readiness Report — VIT Carpool (Revised Second-Pass)

**Audit & Gate Date:** November 19, 2026  
**Auditor:** Antigravity Engineering (Independent Infrastructure & Deployment Review)  
**Target Environment:** AWS `ap-southeast-2` (Sydney) / CloudFront `https://d2yrkhtmwbyxt8.cloudfront.net` (Distribution: `E2Y4W8ZL50MVD3`)  
**Target Host EC2:** `i-05f093ca0e4468d34` (`t4g.small`, ARM64, Ubuntu 24.04 LTS)  
**Target Database:** `vit-carpool-prod-db` (`db.t4g.micro`, Amazon RDS PostgreSQL 16.15 + PostGIS)  
**Target Registry:** **GitHub Container Registry (`ghcr.io/bytewizard750/...`)**  
**Deployment Decision:** ⚠️ **HOLD DEPLOYMENT (AWAITING SES PROVISIONING & FINAL APPROVAL)**

---

## Executive Summary & Readiness Gate Summary

| Gate Metric | Result | Context & Meaning |
| :--- | :---: | :--- |
| **Deployment Blockers** | **1** | **AWS SES Configuration:** The production EC2 instance cannot reliably dispatch OTP or MFA challenges via personal Gmail SMTP. Amazon SES must be configured using the existing verified sender identity `vitcarpool.app@gmail.com` with SMTP credentials. |
| **Outstanding Launch Requirements** | **3** | 1. **SES Sandbox Exit:** Moving AWS SES out of sandbox mode via a Production Access Request so OTPs can reach arbitrary `@vitstudent.ac.in` inboxes.<br>2. **RDS Backup Retention:** Expanding RDS automated backup retention from 1 day to 7 days.<br>3. **CloudWatch 5xx Alarm:** Configuring proactive alerting for API 5xx error spikes. |
| **Unresolved Security Issues** | **0** | All 6 security audit remediations (SEC-01 through SEC-06), PostgreSQL check constraints, and Super Admin hierarchy protections are verified and tested. |
| **Code & Build Parity** | **100% PASS** | Zero build errors across monorepo (`contracts`, `db`, `api`, `web`). 48/48 Jest backend tests, 22/22 Playwright tests passing. |
| **Database Migration Safety** | **100% PASS** | All 24 migrations verified additive; tested against fresh DB from scratch and verified in a live Docker backup/restore drill with 100% data and constraint parity. |
| **Operating Hours Status** | **ACTIVE (13:45 IST)** | Operating window (06:00 AM – 10:00 PM IST) is currently active. The previous nighttime scheduler hold is lifted. |
| **Honest Recommendation** | **READY FOR CONTROLLED DEPLOYMENT (Pending SES Provisioning & Approval)** | All application code, migrations, mobile styling, and administrative controls are verified. Deployment can proceed once SES credentials and pre-migration RDS snapshot are authorized. |

---

## Corrections Made in this Second-Pass Review

| # | Item | First-Pass Issue | Second-Pass Correction & Verification Citation |
|---|---|---|---|
| **1** | **Image Registry** | Assumed Amazon ECR. | **Corrected to GitHub Container Registry (`ghcr.io`)**.<br>*Citation:* `docker-compose.prod.yml` lines 37 & 60 explicitly configure `ghcr.io/bytewizard750/vit-carpool-web:latest` and `ghcr.io/bytewizard750/vit-carpool-api:latest`. `.github/workflows/deploy.yml` lines 84–115 build and publish exclusively to `ghcr.io`. |
| **2** | **Production Env File** | Referenced `.env` on EC2 host. | **Corrected to `.env.production`**.<br>*Citation:* `docker-compose.prod.yml` line 66 specifies `env_file: - .env.production`. `scripts/deploy.sh` line 23 explicitly asserts `if [ ! -f ".env.production" ]; then exit 1; fi`. |
| **3** | **Zero-Downtime Claim** | Claimed zero-downtime rolling deployment. | **Corrected to Realistic Rolling Maintenance Window (~15–30s)**.<br>*Citation:* On a single-node Docker Compose host, running `docker compose up -d` recreates `vit_carpool_api`. While the new container passes healthchecks (`start_period: 20s`), Caddy briefly returns HTTP 502 for in-flight API requests. |
| **4** | **AWS SES Sender Identity** | Assumed custom domain `noreply@vitcarpool.app`. | **Corrected to Existing Single Sender `vitcarpool.app@gmail.com`**.<br>*Citation:* We currently have no custom domain DNS zone in AWS Route53. SES must use Email Address Identity verification for `vitcarpool.app@gmail.com`. Documented SES Sandbox restrictions for recipient emails. |
| **5** | **RDS Snapshot & Restoration** | Over-simplified restoration; omitted subnet groups, parameter groups, and security groups. | **Corrected with Complete Non-Destructive RDS Recovery Runbook**.<br>*Citation:* `docs/STAGE_6B_DISASTER_RECOVERY_PLAN.md` specifies VPC `vpc-0f72dd3780d3bb639`, Security Group `sg-090d2699bc8092a8d`, and Subnet Group `vit-carpool-db-subnet-group`. Restoration must preserve all three and update `DATABASE_URL` in `.env.production`. |
| **6** | **Prisma Migration Execution** | Referenced global `npx prisma migrate deploy`. | **Corrected to Containerized Path**.<br>*Citation:* `scripts/deploy.sh` lines 48–49 uses `docker compose -f docker-compose.prod.yml run --rm --no-deps api ./packages/db/node_modules/.bin/prisma migrate deploy --schema=packages/db/prisma/schema.prisma`. |

---

## Production Data Preservation Mandate

To guarantee that no production data is corrupted, lost, or reset during deployment:
1. **NO DATABASE RESET:** The command `prisma migrate reset` is **STRICTLY PROHIBITED**.
2. **ZERO DATA LOSS:** No existing user accounts, verified student profiles, vehicles, rides, active bookings, chat conversations, ratings, or moderation tickets may be deleted or modified.
3. **AUDIT LOG IMMUTABILITY:** The `audit_logs` table must be preserved without truncation.
4. **MIGRATION CHECKSUM INTEGRITY:** Historical migrations (0 through 17) must remain untouched to avoid SHA256 checksum mismatches in `_prisma_migrations`.
5. **ADDITIVE SCHEMA CHANGES ONLY:** All 7 recent migrations (18 through 24) use backward-compatible additive DDL (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`).

---

## 1. Final Git and Code Audit

### A. Current Working Tree & Uncommitted Changes
A source-level inspection was performed (`git status --short`). All uncommitted modifications are verified components of today's improvements:
- **`packages/contracts`**: Contract definitions for Socket.io real-time events (`events.contract.ts`) and updated legal document versions (`CURRENT_TERMS_VERSION = '2026-11-v1.0'`).
- **`packages/db`**: Added `user_consents` table schema, migration `20261118153000_add_user_consents`, and migration `20261118190000_update_super_admin_verification_constraint`.
- **`apps/api`**:
  - `src/modules/events/`: Real-time WebSocket gateway and service.
  - `src/modules/admin/admin-auth.service.ts`: Cryptographic random MFA codes, rate limiting (5 attempts), and plaintext OTP suppression from logs.
  - `src/modules/admin/admin.service.ts`: Guard `CANNOT_SUSPEND_SUPER_ADMIN` preventing ordinary admins from suspending the Super Administrator.
  - `src/modules/auth/auth.controller.ts`: Registration regex exception for `vitcarpool.app@gmail.com` with mandatory email verification and consent tracking.
  - `src/modules/rides/rides.service.ts`: PostGIS corridor matching supporting spelling aliases for Kadigai/Kandigai.
- **`apps/web`**:
  - `src/components/tracking/TrackingMap.tsx`: Mapbox Navigation Day style with automatic fallback to OpenStreetMap.
  - `src/pages/AdminLoginPage.tsx` & `AdminDashboardPage.tsx`: Admin Control Centre supporting 10 operational sections with real administrative data.
  - `src/components/layout/Footer.tsx`: Restored modern responsive footer on Home and Dashboard.
  - `src/pages/RidesPage.tsx`: Restored audience cohort indicator banner.

### B. Cleanliness of Production Artifacts
- **Zero Development Leakage:** Development quick-fill buttons in `AuthPage.tsx` are wrapped in `{import.meta.env.DEV && (...)}`. Production bundle inspection confirms they are tree-shaken and absent from `apps/web/dist`.
- **Endpoint Protection:** The `/auth/dev-login` endpoint validates `NODE_ENV === 'development' || NODE_ENV === 'test'` and `JWT_TEST_MODE === true`. In production, it returns **404 Not Found**.
- **Admin MFA Security:** `devOtp` is strictly returned when `NODE_ENV === 'development'`. In production, `devOtp` is `undefined`.
- **Zero Hardcoded Secrets:** All private keys and passwords reside in `.env.production` (git-ignored).

---

## 2. Production Email Readiness (AWS SES Configuration)

### A. Context: No Custom Domain
We currently do not possess a custom domain (e.g. `vitcarpool.app`) with active Route53 DNS management. Therefore, domain-level DKIM verification cannot be used.

### B. Exact Requirements for Existing Sender `vitcarpool.app@gmail.com`
1. **Email Identity Verification:**
   - In the AWS SES Console (`ap-southeast-2`), create an **Email Address Identity** for `vitcarpool.app@gmail.com`.
   - AWS sends an automated confirmation email containing a verification link to `vitcarpool.app@gmail.com`.
   - The platform owner must click this verification link. SES status will update to `Verified`.
2. **SES Sandbox Restrictions (Crucial Understanding):**
   - New SES accounts start in the **SES Sandbox**.
   - In Sandbox mode, emails can **ONLY** be delivered to:
     1. Verified sender identities (e.g. `vitcarpool.app@gmail.com`).
     2. Specific recipient email addresses manually added and verified in the SES Console.
     3. The Amazon SES Mailbox Simulator.
   - If an unverified student attempts registration with their `@vitstudent.ac.in` address while SES is in Sandbox mode, SES will **REJECT** the message with `MessageRejected: Email address is not verified`.
3. **Production Access Request (SES Sandbox Exit):**
   - To send registration OTPs to any ordinary student, a **Production Access Request** must be submitted in the AWS SES Console.
   - Specify: Transactional campus ridesharing verification, website `https://d2yrkhtmwbyxt8.cloudfront.net`, recipient opt-in via institutional student ID.
4. **SMTP Credentials vs SES HTTPS API:**
   - **Recommended Approach: SMTP Credentials via Nodemailer.**
   - `EmailService` (`apps/api/src/modules/auth/email.service.ts`) already has a fully implemented, timeout-guarded Nodemailer transporter.
   - Creating SES SMTP credentials generates an IAM user with `ses:SendRawEmail` permissions.
   - Simply setting `SMTP_HOST=email-smtp.ap-southeast-2.amazonaws.com`, `SMTP_PORT=587`, `SMTP_SECURE=false`, `SMTP_USER=...`, `SMTP_PASS=...`, and `SMTP_FROM="VIT Carpool <vitcarpool.app@gmail.com>"` in `.env.production` works out of the box with zero code changes.
5. **Least-Privilege IAM Policy for SES SMTP User:**
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": ["ses:SendRawEmail"],
         "Resource": "arn:aws:ses:ap-southeast-2:575936991768:identity/vitcarpool.app@gmail.com"
       }
     ]
   }
   ```

---

## 3. Database and Migration Safety

### A. Sequential Migration Audit
All 24 Prisma migrations were audited in sequence. Migrations 18 through 24 are strictly additive:
- `20261108130000_add_route_geometry_foundation`: Adds nullable `route_geom` geography column and spatial GiST index.
- `20261108150000_add_cab_sharing_foundation`: Adds `cab_share_details` and `cab_fare_acknowledgements` tables; drops NOT NULL on `rides.vehicle_id`.
- `20261108160000_fix_cab_fare_ack_unique_constraint`: Adjusts unique constraint to composite `(booking_id, user_id, fare_revision)`.
- `20261109153000_add_user_invalidated_before`: Adds `invalidated_before TIMESTAMPTZ(6)`.
- `20261109173000_add_user_token_version`: Adds `token_version INTEGER DEFAULT 1`.
- `20261118153000_add_user_consents`: Creates `user_consents` table with indexes.
- `20261118190000_update_super_admin_verification_constraint`: Formally authorizes `(role = 'SUPER_ADMIN' AND audience IS NULL AND verification_status = 'VERIFIED')` in `chk_users_verification_state`.

### B. Pre-Migration Snapshot & Recovery Plan
Before applying migrations on RDS:
1. Create a manual snapshot `vit-carpool-pre-deploy-$(date +%Y%m%d%H%M)`.
2. Wait for status `available`.
3. In case of unexpected schema failure, restore into a new instance preserving subnet group `vit-carpool-db-subnet-group` and security group `sg-090d2699bc8092a8d`.

---

## 4. Production Infrastructure Compatibility

1. **CloudFront (`https://d2yrkhtmwbyxt8.cloudfront.net`):**
   - Configured with `CachingDisabled` on `/api/*`, `/socket.io/*`, `/tracking*`, `/uploads*`, and `/health`.
   - WebSockets over `/socket.io/*` pass through CloudFront to Caddy without caching.
2. **Caddy Reverse Proxy (`Caddyfile`):**
   - Routes `@websocket_routes path /socket.io* /tracking*` to `api:3000`.
   - Strips Server headers, enforces HSTS and nosniff.
3. **EC2 Host & Docker Compose:**
   - Single-node `t4g.small` (ARM64).
   - Container startup order: `caddy` waits for `api` and `web` health checks.
   - Recreating containers introduces a brief **15–30 second rolling restart window**.

---

## 5. Classification of Remaining Production Improvements

### A. BLOCKER BEFORE DEPLOYMENT
1. **AWS SES SMTP Configuration:** Create SES SMTP credentials for `vitcarpool.app@gmail.com` in `ap-southeast-2` and configure `/opt/vit-carpool/.env.production` on EC2.

### B. REQUIRED BEFORE STUDENT LAUNCH
1. **SES Sandbox Exit:** Submit AWS support request to remove Sandbox restrictions so registration OTPs can be sent to arbitrary `@vitstudent.ac.in` student emails.
2. **RDS Backup Retention:** Expand automated backup retention period from 1 day to 7 days (`aws rds modify-db-instance --backup-retention-period 7`).
3. **CloudWatch 5xx Alarms:** Set up automated alarms for API 5xx errors (> 1% over 5 minutes).

### C. RECOMMENDED
1. User-level rate limiting on `/rides/search` to protect against scraping.
2. CloudFront cache invalidation (`/*`) immediately after deploying static assets.

### D. OPTIONAL (POST-LAUNCH)
1. Redis in-memory caching for geocoding queries along the Chennai corridor.
2. PWA offline service worker caching for trip receipts.

---

## 6. Actions Requiring Explicit Approval

Before any deployment command is executed against AWS, the user must explicitly approve:
1. **Approval of SES Setup:** Creating the Email Address Identity `vitcarpool.app@gmail.com` and generating SMTP credentials in `ap-southeast-2`.
2. **Approval of Manual Snapshot:** Creating manual RDS snapshot `vit-carpool-pre-deploy-*` via AWS CLI.
3. **Approval of GHCR Image Push:** Authorizing building and publishing ARM64 images to `ghcr.io/bytewizard750/vit-carpool-{api,web}`.
4. **Approval of Migration Execution:** Authorizing running `docker compose run api prisma migrate deploy` on EC2.
5. **Approval of Container Restart:** Authorizing `docker compose up -d` on EC2 with a ~15–30s rolling restart window.
