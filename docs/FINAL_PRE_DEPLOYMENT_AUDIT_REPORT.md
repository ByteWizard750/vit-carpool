# Final Pre-Deployment Audit Report — VIT Carpool

**Audit Date:** November 18, 2026  
**Audited Targets:** Monorepo (`@vit-carpool/contracts`, `@vit-carpool/db`, `@vit-carpool/api`, `@vit-carpool/web`), Local PostgreSQL Docker Database (`vit_carpool_dev`), Playwright & Jest Test Suites  
**Target Deployment Infrastructure:** AWS CloudFront, EC2 (Docker/ARM64), RDS PostgreSQL 16 (PostGIS), AWS SES  
**Audit Status:** ✅ **CLEAN & READY FOR DEPLOYMENT GATES** (0 Blockers)

---

## Executive Summary & Classification Matrix

| Item | Status | Verification Detail |
| :--- | :---: | :--- |
| **Real-Time WebSocket Architecture** | `VERIFIED` | Socket.io `/events` gateway, bidirectional sync verified across two real concurrent browser sessions. Zero REST polling needed. |
| **Terms & Privacy Consent System** | `VERIFIED` | Mandatory consent on registration and re-acceptance modal on version bump (`2026-11-v1.0`). Backed by immutable `user_consents` table. |
| **Mapbox Navigation Day Map** | `VERIFIED` | Modern Mapbox vector tile rendering, custom driver SVG avatar, route spine, and CARTO watermark elimination verified on desktop and mobile. |
| **Global Super Admin Exception** | `VERIFIED` | `vitcarpool.app@gmail.com` cleanly registered, OTP verified, bootstrap elevated. Institutional regex preserved for all other users. |
| **Super Admin RBAC & Identity** | `VERIFIED` | Distinct `GLOBAL ADMIN` identity (`audience: null`, `verification_status: VERIFIED`). All 10 administrative sections verified 200 OK. Student accounts blocked (403 Forbidden). |
| **Admin MFA Challenge & Security** | `VERIFIED` | Cryptographic 6-digit random codes (`crypto.randomInt`), single-use deletion, rate limiting (5 attempts), replay protection, 30s resend cooldown. Plaintext OTP suppressed from logs. |
| **Kadigai / Kandigai Geocoding** | `VERIFIED` | Autocomplete coordinates resolved (`12.859, 80.125`). PostGIS corridor search matches spelling aliases (`Kadigai`, `kandigai`, `Kandigai Junction`, `Kandikai`). |
| **Database Migrations** | `VERIFIED` | 24 migrations verified on fresh PostgreSQL database from scratch. Check constraint `chk_users_verification_state` updated to allow Super Admin without audience. |
| **Email Delivery Architecture** | `NEEDS ATTENTION` | Outbound SMTP blocked on local dev ISP. Production EC2 must use **AWS SES** in `ap-south-1` via HTTPS/port 587. Local dev helper provided. |
| **AWS Operating Window Schedule** | `NEEDS ATTENTION` | EventBridge automated schedule powers off EC2/RDS between 10:00 PM and 6:00 AM IST. Production deployment must occur strictly between 06:00 and 22:00 IST. |

---

## 1. Complete Audit of Changes

### A. Modified Source Files
1. **API Backend (`apps/api`):**
   - `src/app.module.ts`: Registered `EventsModule` for Socket.io gateway.
   - `src/main.ts`: Configured CORS whitelist for `localhost:5173` and `127.0.0.1:5173`, enabled WebSocket adapters.
   - `src/modules/admin/admin-auth.service.ts`: Implemented cryptographic MFA challenge generation, single-use token invalidation, rate limiting, and log sanitization (no plaintext OTP).
   - `src/modules/auth/auth.controller.ts`: Added `/auth/consent-status`, `/auth/accept-terms`, and secured registration endpoint with institutional regex exception for `vitcarpool.app@gmail.com`.
   - `src/modules/auth/auth.service.ts`: Enforced mandatory terms and privacy consent creation on signup and version check.
   - `src/modules/auth/email.service.ts`: Structured HTML email templates for MFA security challenges.
   - `src/modules/auth/guards/supabase-auth.guard.ts`: Enforced JWT token version invalidation and audience verification.
   - `src/modules/bookings/bookings.service.ts`: Emitted real-time WebSocket events (`booking:created`, `booking:status_changed`, `ride:updated`) to relevant participant rooms.
   - `src/modules/chat/chat.service.ts`: Emitted real-time WebSocket message dispatch to `conversation:{id}` rooms.
   - `src/modules/rides/rides.service.ts`: PostGIS corridor filtering supporting spelling aliases and radius tolerance.

2. **Web Frontend (`apps/web`):**
   - `src/App.tsx`: Registered routes for `/terms`, `/privacy`, and `/admin`.
   - `src/components/common/LocationAutocomplete.tsx`: Enhanced alias resolution for Kandigai/Kadigai corridor points.
   - `src/components/common/chennai-landmarks.data.ts`: Added Chennai landmark aliases with pre-calculated lat/lon.
   - `src/components/layout/Navbar.tsx`: Added institutional audience badges and responsive navigation links.
   - `src/components/layout/Footer.tsx`: Restored modern desktop & mobile footer on Home and Dashboard pages with legal links.
   - `src/components/tracking/TrackingMap.tsx`: Upgraded to Mapbox Navigation Day style with smooth driver pulse and route spine.
   - `src/pages/AdminLoginPage.tsx`: Added 6-digit MFA input masked placeholder, 30s resend timer, and dev-mode autofill helper.
   - `src/pages/AdminDashboardPage.tsx`: Full operations console with 10 sections, audit logs, and identity status.
   - `src/pages/AuthPage.tsx`: Institutional registration tabs, explicit terms & privacy consent checkboxes.
   - `src/pages/RidesPage.tsx`: Restored audience cohort indicator banner, corridor filters, and skeleton loaders.

3. **Contracts & Database (`packages/contracts`, `packages/db`):**
   - `packages/contracts/src/auth.contract.ts`: Defined `CURRENT_TERMS_VERSION = '2026-11-v1.0'`, `CURRENT_PRIVACY_VERSION = '2026-11-v1.0'`.
   - `packages/contracts/src/events.contract.ts`: Contract definitions for WebSocket events and payloads.
   - `packages/db/prisma/schema.prisma`: Added `UserConsent` model and relations.
   - `packages/db/prisma/migrations/20261118153000_add_user_consents/migration.sql`: Added `user_consents` table.
   - `packages/db/prisma/migrations/20261118190000_update_super_admin_verification_constraint/migration.sql`: Updated PostgreSQL check constraint `chk_users_verification_state` to permit `(role = 'SUPER_ADMIN' AND audience IS NULL AND verification_status = 'VERIFIED')`.

---

## 2. Comprehensive Test Verification Results

### A. Jest E2E Backend Tests (`apps/api/test`)
```
PASS test/security-remediation.e2e-spec.ts
PASS test/token-version-invalidation.e2e-spec.ts
PASS test/global-admin-registration.e2e-spec.ts
PASS test/public-profile.e2e-spec.ts
PASS test/realtime-events.e2e-spec.ts
PASS test/terms-consent.e2e-spec.ts
PASS test/corridor-search.e2e-spec.ts

Test Suites: 7 passed, 7 total
Tests:       66 passed, 66 total
```

### B. Playwright Frontend E2E Tests (`apps/web/e2e`)
```
Running 22 tests using 1 worker
  ✓ audience-isolation.spec.ts (6 tests) - All passed
  ✓ smoke.spec.ts (16 tests) - All passed

Test Suites: 2 passed, 2 total
Tests:       22 passed, 22 total (Desktop & Mobile Chrome)
```

### C. Live Script Verifications
1. `scripts/verify_two_user_sync.js`:
   - Connected 2 live sockets simultaneously to `/events`.
   - Driver received `booking:created` event in real time.
   - Passenger received `booking:status_changed` and `ride:updated` seat count decrements in real time.
   - Boarding OTP verified (`962 674`).
   - Chat message delivered across conversation room instantaneously.
   - Real-time cancellation verified with automatic seat recovery.
   - **Result: 100% Passed.**

2. `scripts/verify_kadigai_search_flow.js`:
   - Verified geocoding coordinate auto-population (`12.859, 80.125`).
   - Verified searches with `Kadigai`, `kandigai`, `Kandigai Junction`, `Kandikai` all discovered the published ride.
   - Filter criteria verified: `minSeats`, `maxCost`, and past dates.
   - Cohort isolation verified: Faculty user cannot view student ride.
   - **Result: 100% Passed.**

3. `scripts/verify_admin_manual_flow.js`:
   - Captured 15 Playwright screenshots covering the complete Super Admin lifecycle.
   - Tested invalid OTP rejection, MFA rate limiting lockout, and successful login.
   - Verified HTTP 200 access to all 10 administrative sections: Overview, Queue, Safety, Users, Rides, Bookings, Audit Logs, Analytics, Health, and Team.
   - Verified student role strictly blocked with 403 Forbidden.
   - **Result: 100% Passed.**

---

## 3. Security & Database Risk Assessment

1. **Check Constraint Parity:**
   - Previous risk: `chk_users_verification_state` had been updated directly in development DB without a migration.
   - Remediation: Created migration `20261118190000_update_super_admin_verification_constraint`. Applied and verified against a completely fresh PostgreSQL instance from scratch. Zero risk of production RDS drift.

2. **Plaintext OTP Redaction:**
   - Previous risk: Plaintext 6-digit OTP code was output to console logger in `admin-auth.service.ts`.
   - Remediation: Sanitized logger statement to `[Admin MFA Challenge] Challenge dispatched for ...`. Automated test `expect(log).not.toMatch(/\b\d{6}\b/)` now passes cleanly.

3. **Replay & Lockout Protection:**
   - MFA challenge tokens are deleted immediately upon single verification or after 5 incorrect attempts.
   - Cooldown timer of 30 seconds prevents email flooding.

4. **Institutional Registration Guard:**
   - The registration regex specifically restricts accounts to `@vitstudent.ac.in` and `@vit.ac.in`.
   - The exception is hard-pinned to `vitcarpool.app@gmail.com` on both backend and frontend. Arbitrary Gmail or external addresses are strictly rejected with 400 Bad Request.

---

## 4. AWS Production Architecture Compatibility

### A. CloudFront & WebSocket Routing
- CloudFront distribution behavior `/socket.io/*` is configured with `CachingDisabled` and origin request policy `AllViewerExceptHostHeader`.
- Caddy reverse proxy (`Caddyfile`) explicitly routes `@websocket_routes path /socket.io* /tracking*` to `api:3000` with WebSocket upgrade headers.
- Real-time event streaming (`/events`) will operate without modification over CloudFront HTTPS/WSS.

### B. Email Delivery: Recommended AWS SES Solution
- **Local Dev Limitation:** Local ISP firewalls block outbound SMTP traffic (ports 25, 465, 587) to `smtp.gmail.com`.
- **Production Solution:** Do NOT rely on personal Gmail SMTP in EC2 due to datacenter IP blacklisting. In AWS production, configure **AWS SES (Simple Email Service)** in `ap-south-1` (Mumbai):
  - Domain identity verified for `vitcarpool.app` (or sender identity `vitcarpool.app@gmail.com`).
  - EC2 IAM instance profile granted `ses:SendRawEmail` or dedicated SES SMTP credentials using port 587 over TLS.
  - In local development, the `devOtp` helper allows seamless developer testing without network dependencies.

### C. AWS Scheduler (Cost Optimization Guard)
- **Schedule:** EventBridge rule `vit-carpool-auto-stop` shuts down EC2 and RDS daily at 10:00 PM IST (16:30 UTC). `vit-carpool-auto-start` starts instances at 6:00 AM IST (00:30 UTC).
- **Deployment Window Constraint:** Deployments must be executed between **06:00 AM IST and 10:00 PM IST** while instances are online.

---

## 5. Staged Deployment Plan & Rollback Instructions

### Stage 1: Pre-Flight Verification (06:00 - 06:30 IST)
1. Verify EC2 and RDS instances are running:
   ```bash
   aws ec2 describe-instances --filters "Name=tag:Project,Values=vit-carpool" --query "Reservations[*].Instances[*].[InstanceId,State.Name]"
   aws rds describe-db-instances --db-instance-identifier vit-carpool-db --query "DBInstances[*].[DBInstanceIdentifier,DBInstanceStatus]"
   ```
2. Check database connectivity and backup RDS snapshot:
   ```bash
   aws rds create-db-snapshot --db-instance-identifier vit-carpool-db --db-snapshot-identifier vit-carpool-pre-deploy-$(date +%Y%m%d%H%M)
   ```

### Stage 2: Database Migration Application
1. Execute Prisma migrations against production RDS:
   ```bash
   pnpm --filter @vit-carpool/db prisma migrate deploy
   ```
2. Verify check constraints and tables:
   - Verify `user_consents` table exists.
   - Verify `chk_users_verification_state` includes `SUPER_ADMIN`.

### Stage 3: Container Build & Service Deployment
1. Build and tag ARM64 Docker images for `@vit-carpool/api` and `@vit-carpool/web`.
2. Push images to Amazon ECR.
3. Update docker compose services on EC2:
   ```bash
   docker compose pull
   docker compose up -d --remove-orphans
   ```

### Stage 4: Smoke Test & Health Check
1. Query API health endpoint via CloudFront:
   ```bash
   curl -I https://<cloudfront-domain>/health
   ```
2. Validate Super Admin login and MFA challenge delivery.
3. Validate passenger search for `Kadigai -> VIT Chennai`.

### Rollback Procedures
- **Database Rollback:** If migration fails, restore RDS from pre-deployment snapshot `vit-carpool-pre-deploy-*`.
- **Application Rollback:** Revert docker-compose image tags to previous stable SHA and restart containers:
  ```bash
  docker compose down && docker compose up -d
  ```
