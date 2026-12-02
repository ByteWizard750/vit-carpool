# VIT Chennai Carpool Platform — Pre-Launch Final Release Audit

**Document Version:** 1.0.0  
**Audit Date:** November 9, 2026  
**Auditor:** Antigravity Automated Release & Security Audit Team  
**Scope:** Full Monorepo Read-Only Release Audit (`apps/web`, `apps/api`, `packages/db`, `packages/contracts`, `scripts`, `docs`)  
**Monorepo Version:** v0.1.0  
**Test Suite Status:** 36/36 Suites Passed (650/650 Tests Passed, 0 Failed)  
**Functional QA Status:** 45/45 Test Cases Passed (0 Defects)  
**Typecheck Status:** 0 Errors across 5 Workspace Projects  
**Final Release Verdict:** 🚀 **READY FOR CONTROLLED STAGING**

---

## 1. Executive Summary & Release Verdict

A comprehensive, strictly read-only pre-launch release audit was conducted on the VIT Chennai Carpooling platform codebase. Every layer of the monorepo was inspected: web frontend, backend REST API, WebSocket location gateway, database schemas and migrations, cryptographic primitives, external integrations, and repository hygiene.

### Final Verdict: **READY FOR CONTROLLED STAGING**

The application code is functionally complete, thoroughly tested, and securely hardened. All functional flows, mobile responsiveness layouts (320px to 1024px), administrative RBAC operations, and security remediations (SEC-01 through SEC-06 plus database-backed `tokenVersion` session invalidation) are fully implemented and verified.

However, **production pilot launch cannot be declared** until real-world external integrations are validated in a live staging environment:
1. **Real SMTP Delivery:** Institutional email delivery to `@vitstudent.ac.in` (Google Workspace for Education) and `@vit.ac.in` (Microsoft 365) inboxes must be validated with live campus spam filters and SPF/DKIM records.
2. **Production Secrets & Infrastructure Provisioning:** Staged deployment requires production RSA keypairs, Mapbox API quotas, VAPID push keys, and reverse proxy SSL termination.

---

## 2. Area 1: Repository Health & Hygiene

### 2.1 Git Status & Branch Tracking
- **Branch:** `main` tracking `origin/main` (Synchronized at commit `fa379ee`).
- **Tracked Modifications:** 14 files modified locally in working directory:
  - Core security remediations: `apps/api/src/main.ts`, `apps/api/src/modules/admin/admin-auth.service.ts`, `apps/api/src/modules/auth/auth.service.ts`, `apps/api/src/modules/auth/guards/supabase-auth.guard.ts`, `apps/api/src/modules/bookings/boarding-otp.service.ts`, `apps/api/src/modules/notifications/push-endpoint.validator.ts`, `apps/api/src/modules/notifications/web-push.service.ts`, `apps/api/src/modules/tracking/tracking-auth.service.ts`.
  - Database schema: `packages/db/prisma/schema.prisma` (added `tokenVersion`).
  - Configuration: `.env.example`, `pnpm-lock.yaml`, `apps/api/package.json`.
- **Untracked Artifacts:** All untracked files are verified audit reports, test suites (`security-remediation.e2e-spec.ts`, `token-version-invalidation.e2e-spec.ts`), migrations (`20261109153000_add_user_invalidated_before`, `20261109173000_add_user_token_version`), and QA runners.
- **Action Required:** Commit the staged hardening changes cleanly prior to staging release.

### 2.2 Secrets & Credential Exposure Scan
- **Tracked Secret Files:** 0 (`.env`, `.pem`, `.key`, `.p8`, `.crt` files are verified absent from git index).
- **.gitignore Coverage:** Correctly excludes `.env*`, `node_modules`, build outputs (`dist/`, `build/`, `out/`), generated Prisma client, logs, temporary uploads (`uploads/`), and OS metadata.
- **Hardcoded Secret Scan:**
  - `apps/api/src/modules/auth/jwt-keys.fixture.ts` and `apps/web/e2e/helpers/auth.ts` contain deterministic test RSA keys. Both strictly assert that `process.env.NODE_ENV !== 'production'` and fail fast if evaluated in production.
  - Zero hardcoded API keys, JWT secrets, database passwords, or SMTP credentials exist in production source code.
- **.env.example Correctness:** Contains sanitized placeholders for all mandatory variables with instructions for secure key generation (`openssl genrsa`, `openssl rand -hex 32`, `web-push generate-vapid-keys`).

---

## 3. Area 2: Application Completeness & Route Audit

### 3.1 Codebase Integrity
- **TODO / FIXME / HACK Search:** Zero active TODOs, FIXMEs, or stubbed placeholders exist in application code across `apps/api/src/`, `apps/web/src/`, `packages/db/`, and `packages/contracts/`.
- **Development-Only Code Isolation:**
  - In `apps/web/src/pages/AuthPage.tsx` and `LocationAutocomplete.tsx`, local developer quick-fill buttons are wrapped in `{import.meta.env.DEV && (...) }`.
  - Inspection of production build bundle (`apps/web/dist/assets/index-*.js`) confirmed that all development buttons and test credentials are completely tree-shaken and absent.
  - In `apps/api/src/modules/auth/auth.controller.ts`, `POST /api/auth/dev-login` fails closed with HTTP 404 Not Found whenever `NODE_ENV === 'production'` or `JWT_TEST_MODE !== true`.

### 3.2 Frontend Route Inventory (`apps/web/src/App.tsx`)

| Route | Component | Access Control | Error / Loading State | Completeness Status |
|:---|:---|:---|:---|:---:|
| `/` | `LandingPage` | Public | Full mobile/desktop responsiveness | **COMPLETE** |
| `/auth` | `AuthPage` | Public | Institutional email validation, OTP timer | **COMPLETE** |
| `/admin/login` | `AdminLoginPage` | Public | Dedicated 2FA MFA challenge handling | **COMPLETE** |
| `/how-it-works` | `HowItWorksPage` | Public | Static guide & illustrations | **COMPLETE** |
| `/safety` | `SafetyPage` | Public | Safety guidelines & emergency contacts | **COMPLETE** |
| `/rides` | `RidesPage` | Public / Member | Spatial corridor search, filters, pricing | **COMPLETE** |
| `/dashboard` | `DashboardPage` | Protected | Active rides, bookings, quick actions | **COMPLETE** |
| `/profile` | `ProfilePage` | Protected | Verification status, ID upload, vehicle list | **COMPLETE** |
| `/offer-ride` | `OfferRidePage` | Verified Only | Form validation, geocoding autocomplete | **COMPLETE** |
| `/my-rides` | `MyRidesPage` | Verified Only | Driver ride management, passenger approvals | **COMPLETE** |
| `/rides/:id/track` | `LiveRideTrackingPage` | Verified Only | Real-time Socket.IO telemetry & Leaflet map | **COMPLETE** |
| `/bookings` | `BookingsPage` | Verified Only | Passenger booking tickets, boarding OTP display | **COMPLETE** |
| `/vehicles` | `VehiclesPage` | Verified Only | Vehicle CRUD, plate uniqueness validation | **COMPLETE** |
| `/recurring-commutes` | `RecurringCommutesPage` | Verified Only | Weekly schedule template configuration | **COMPLETE** |
| `/messages` | `MessagesPage` | Verified Only | Active conversation list, unread indicators | **COMPLETE** |
| `/messages/:id` | `ChatDetailPage` | Verified Only | Booking-specific real-time chat, participant check | **COMPLETE** |
| `/notifications` | `NotificationsPage` | Verified Only | Inbox, mark-as-read, Web Push opt-in | **COMPLETE** |
| `/ride-alerts` | `RideAlertsPage` | Verified Only | Route alert subscriptions and triggers | **COMPLETE** |
| `/admin` | `AdminDashboardPage` | Admin Only | User moderation, verification reviews, audit logs | **COMPLETE** |
| `*` | `NotFoundPage` | Public | 404 navigation recovery | **COMPLETE** |

---

## 4. Area 3: Security Hardening Verification

### 4.1 Verification of Remediations SEC-01 through SEC-06

| Finding | Area | Vulnerability | Remediation Status | Verification Proof |
|:---|:---|:---|:---:|:---|
| **SEC-01** | Admin Security | Plaintext MFA challenge logged in console; incomplete 6-digit upper bound (`999999` unreachable) | **REMEDIATED** | Code uses `crypto.randomInt(100000, 1000000)`. Sanitized log: `"Challenge dispatched for <email>"`. Verified in `security-remediation.e2e-spec.ts`. |
| **SEC-02** | Cryptography | Hardcoded fallback secrets for HMAC and boarding OTP encryption | **REMEDIATED** | Removed all fallback secrets. Services throw `[SecurityError]` if `OTP_HMAC_SECRET` is missing in non-test mode. `env.validation.ts` enforces $\ge 16$ chars in production. |
| **SEC-03** | API Security | SSRF risk via arbitrary push notification URLs | **REMEDIATED** | `push-endpoint.validator.ts` enforces HTTPS (port 443), rejects private/loopback/cloud metadata IPs, and whitelists browser vendor push domains (FCM, Apple, Mozilla, Windows). |
| **SEC-04** | API Security | Missing security headers; `X-Powered-By: Express` fingerprint | **REMEDIATED** | Registered Helmet with `nosniff`, `SAMEORIGIN`, `noopen`. Framework fingerprint disabled via `expressApp.disable('x-powered-by')`. |
| **SEC-05** | API Security | OpenAPI / Swagger docs exposed to unauthenticated public | **REMEDIATED** | Swagger documentation setup is conditionally bypassed when `NODE_ENV === 'production'`. |
| **SEC-06** | Session Mgmt | Stateless JWT logout without server-side invalidation & Token Resurrection | **REMEDIATED** | Replaced timestamp revocation with database-backed `tokenVersion` architecture. PostgreSQL `token_version` incremented atomically on logout. Verified zero token resurrection across rapid re-logins. |

### 4.2 Cohort Separation & RBAC Integrity
- **Student / Faculty Isolation:** Enforced at database query layer in `RidesService`, `BookingsService`, and `CorridorMatcherService`. Faculty members cannot view, book, or share vehicles with students, and vice versa.
- **Admin RBAC:** Enforced via `AdminGuard` and `AdminPermissionsGuard`. Role hierarchy (`MODERATOR`, `ADMIN`, `SUPER_ADMIN`) mapped to granular permissions (`USER_READ`, `USER_SUSPEND`, `RIDE_CANCEL`, `REPORT_RESOLVE`, etc.).
- **File Upload Validation:** `UploadsService` enforces 5MB limit, validates file magic bytes (JPEG `0xFFD8FF`, PNG `0x89504E47`, WEBP `RIFF/WEBP`), generates random UUID filenames, and serves presigned S3 URLs expiring in 15 minutes.

---

## 5. Area 4: Database Health & Migration Consistency

### 5.1 Migration Alignment
- **Migrations Applied:** 22 total migrations in `packages/db/prisma/migrations/`.
- **Status:** Both `vit_carpool_dev` and `vit_carpool_test` databases report `Database schema is up to date!`.
- **Migration History:**
  - Foundation: `0_init_foundation`, `identity_and_verification`, `add_vehicles`, `add_rides`, `add_bookings`, `add_ride_spatial_coordinates`
  - Features: `add_chat_and_ratings`, `add_idempotency_keys`, `add_otp_verifications`, `add_recurring_commutes`, `add_ride_alerts_and_notifications`, `add_trust_safety_and_moderation`, `add_realtime_tracking_and_boarding`, `add_secure_boarding_otp`, `add_user_avatar_and_vehicle_image`, `add_admin_rbac_and_operations`, `add_route_geometry_foundation`, `add_cab_sharing_foundation`
  - Security & Stabilization: `add_user_invalidated_before`, `add_user_token_version`

### 5.2 Concurrency & Transaction Safety
- Critical transactional state changes (booking request approval, seat decrement, boarding OTP verification, admin moderation actions) utilize PostgreSQL row-level locks via `SELECT ... FOR UPDATE` tagged template queries (`$queryRaw`).
- Atomic Prisma increments (`tokenVersion: { increment: 1 }`) serialize concurrent logout requests under database row-level locking, preventing race conditions.
- Extensive index coverage exists across all high-frequency query filters (`[audience, status, departureTime]`, `[recipientId, isRead]`, `[rideId, boardingStatus]`, `[actorId]`).

---

## 6. Area 5: External Integrations Status

| Integration | Technology | Environment Requirement | Local Dev Status | Production Staging Action Required |
|:---|:---|:---|:---|:---|
| **Email / OTP** | Nodemailer / Gmail SMTP | `SMTP_USER`, `SMTP_PASS`, `SMTP_HOST`, `SMTP_PORT` | Fallback simulated (console warning) | **CRITICAL:** Configure Google Workspace / Microsoft 365 app password or AWS SES relay; test delivery to real `@vitstudent.ac.in` and `@vit.ac.in` inboxes. |
| **Geocoding & Matrix** | Mapbox Directions API | `MAPBOX_ACCESS_TOKEN`, `LOCATION_PROVIDER=mapbox` | Fallback active (`mock` / campus heuristic) | Configure active Mapbox API token with billing quota; test routing in Vandalur-Kelambakkam corridor. |
| **Route Geometry** | Project OSRM | `ROUTE_GEOMETRY_PROVIDER=osrm`, `OSRM_ROUTER_URL` | Active (`https://router.project-osrm.org`) | Self-host OSRM container or use Mapbox Directions for high-availability production SLA. |
| **Web Push** | Web-Push VAPID | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Fallback active (In-app notifications work) | Generate production VAPID keypair (`npx web-push generate-vapid-keys`). |
| **Live Telemetry** | Socket.IO WebSocket | Port 3000 / `/tracking` gateway | Fully verified (13/13 e2e tests passed) | Configure WebSocket proxying in Nginx/ALB (`Upgrade: websocket`, `Connection: Upgrade`). |
| **Object Storage** | AWS S3 / Local Disk | `STORAGE_PROVIDER=s3`, `S3_BUCKET_NAME`, `AWS_ACCESS_KEY_ID` | Local disk (`uploads/`) | Provision private AWS S3 bucket (`ap-south-1`) with CORS and presigned URL access. |

---

## 7. Categorized Release Findings Catalog

### 🚨 BLOCKER (Must be resolved before pilot users are onboarded)

#### FINDING-01: SMTP Delivery Unconfigured in Deployment Environment
- **File & Line:** [`apps/api/src/modules/auth/email.service.ts#L49-L52`](file:///Users/rohan/Vit-Carpool/apps/api/src/modules/auth/email.service.ts#L49-L52)
- **Why It Matters:** Without valid `SMTP_USER` and `SMTP_PASS` in the deployment environment, OTP emails are not dispatched. Real students and faculty cannot complete signup or signin.
- **Requirement:** Configuration & Real-World Staging Test.
- **Recommended Action:** Obtain institutional SMTP relay credentials or an AWS SES identity configured with SPF, DKIM, and DMARC for `vitcarpool.app`. Perform end-to-end delivery tests to real `@vitstudent.ac.in` and `@vit.ac.in` inboxes.

---

### ⚠️ HIGH (Must be completed for staging deployment)

#### FINDING-02: Uncommitted Security Hardening & Migration Changes
- **File & Line:** Git working tree (14 modified files, 16 untracked files).
- **Why It Matters:** The security remediations (SEC-01 through SEC-06), database migration `add_user_token_version`, and regression test suites currently exist only in the working tree.
- **Requirement:** Git Workflow.
- **Recommended Action:** Stage and commit the remediations with a structured conventional commit message (`feat(security): implement database tokenVersion session invalidation and apply SEC-01 through SEC-06 hardening`).

#### FINDING-03: Production RS256 Keypair Generation Required
- **File & Line:** [`apps/api/src/config/env.validation.ts#L157-L167`](file:///Users/rohan/Vit-Carpool/apps/api/src/config/env.validation.ts#L157-L167)
- **Why It Matters:** In production (`NODE_ENV=production`), `env.validation.ts` enforces that `JWT_PRIVATE_KEY` and `JWT_PUBLIC_KEY` must be set. The application will refuse to start without them.
- **Requirement:** Configuration / Key Generation.
- **Recommended Action:** Execute `openssl genrsa -out private.pem 2048 && openssl rsa -in private.pem -pubout -out public.pem` and inject the base64 or escaped PEM values into the production environment / AWS SSM Parameter Store.

#### FINDING-04: HTTPS & Domain Configuration Required for Production Cookies & Web Push
- **File & Line:** [`apps/api/src/main.ts#L23-L29`](file:///Users/rohan/Vit-Carpool/apps/api/src/main.ts#L23-L29), [`apps/web/src/features/notifications/useWebPush.ts`](file:///Users/rohan/Vit-Carpool/apps/web/src/features/notifications/useWebPush.ts)
- **Why It Matters:** Browser Service Workers and Web Push APIs require a secure origin (`https://`). Cross-origin cookie exchange and PWA features fail over insecure HTTP.
- **Requirement:** Infrastructure / Reverse Proxy.
- **Recommended Action:** Configure Nginx or AWS Application Load Balancer with an ACM / Let's Encrypt SSL/TLS certificate terminating at `https://vitcarpool.app`.

---

### 🟡 MEDIUM (Should be addressed during staging stabilization)

#### FINDING-05: Auth Rate Limiter In-Memory State Across Scaled Instances
- **File & Line:** [`apps/api/src/modules/auth/guards/auth-rate-limiter.guard.ts#L28`](file:///Users/rohan/Vit-Carpool/apps/api/src/modules/auth/guards/auth-rate-limiter.guard.ts#L28)
- **Why It Matters:** `AuthRateLimiterGuard` stores client IP sliding windows in a static process memory `Map`. If multiple API containers/instances are deployed behind a round-robin load balancer without IP affinity, an attacker's requests could be spread across instances, effectively multiplying their rate limit threshold.
- **Requirement:** Infrastructure / Reverse Proxy Configuration.
- **Recommended Action:** Configure sticky sessions / IP affinity on the reverse proxy, or enforce rate limiting at the upstream ingress level (e.g., Nginx `limit_req_zone`, Cloudflare Rate Limiting, or AWS WAF).

#### FINDING-06: Production Location Provider Quota Provisioning
- **File & Line:** [`apps/api/src/modules/locations/locations.service.ts#L55-L66`](file:///Users/rohan/Vit-Carpool/apps/api/src/modules/locations/locations.service.ts#L55-L66)
- **Why It Matters:** In production, `env.validation.ts` prohibits `LOCATION_PROVIDER=mock`. Mapbox API calls require an active billing plan and valid token.
- **Requirement:** Configuration.
- **Recommended Action:** Provision a dedicated Mapbox account token with appropriate monthly quotas for geocoding and ETA calculations.

#### FINDING-07: PostgreSQL Connection Pool Sizing for Surges
- **File & Line:** [`packages/db/prisma/schema.prisma#L3`](file:///Users/rohan/Vit-Carpool/packages/db/prisma/schema.prisma#L3)
- **Why It Matters:** Prisma defaults to `connection_limit = (num_physical_cpus * 2) + 1` (typically 5 to 10 connections). During peak morning and evening carpooling booking surges with `FOR UPDATE` transactions, connection exhaustion could lead to request queuing.
- **Requirement:** Configuration / Performance Tuning.
- **Recommended Action:** Configure `DATABASE_URL` with explicit pool sizing (e.g., `?connection_limit=25&pool_timeout=10`) tuned to the PostgreSQL RDS / container instance capacity.

---

### 🟢 LOW & INFORMATIONAL

#### FINDING-08: Dormant `invalidated_before` Column in Users Table
- **File & Line:** [`packages/db/prisma/schema.prisma#L95`](file:///Users/rohan/Vit-Carpool/packages/db/prisma/schema.prisma#L95)
- **Why It Matters:** The `invalidated_before` column was replaced by `token_version`. Repository search confirmed zero reads and zero writes. Retaining it poses no security or operational risk, but represents schema debt.
- **Requirement:** Future Maintenance Migration.
- **Recommended Action:** In a future post-launch maintenance window, create a Prisma migration to drop the unused column: `ALTER TABLE users DROP COLUMN invalidated_before;`.

#### FINDING-09: VAPID Keys for Browser Push Notifications
- **File & Line:** [`apps/api/src/modules/notifications/web-push.service.ts#L30-L40`](file:///Users/rohan/Vit-Carpool/apps/api/src/modules/notifications/web-push.service.ts#L30-L40)
- **Why It Matters:** When VAPID keys are missing, the system gracefully falls back to in-app notifications and Socket.IO. Web Push alerts will not trigger on commuter lock screens until keys are configured.
- **Requirement:** Configuration.
- **Recommended Action:** Generate production VAPID keys via `npx web-push generate-vapid-keys` and inject into `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`.

---

## 8. Staging-to-Pilot Launch Checklist

```
[ ] 1. Commit and push current security remediations to GitHub main branch.
[ ] 2. Provision Staging EC2 instance (t4g.small) in AWS ap-south-1 (Mumbai).
[ ] 3. Generate production secrets:
       - openssl genrsa -out private.pem 2048 && openssl rsa -in private.pem -pubout -out public.pem
       - openssl rand -hex 32 (OTP_HMAC_SECRET)
       - npx web-push generate-vapid-keys
[ ] 4. Inject secrets into Staging environment (.env.production / AWS SSM).
[ ] 5. Run deploy.sh pre-flight:
       - docker compose -f docker-compose.prod.yml pull
       - prisma migrate deploy
       - docker compose -f docker-compose.prod.yml up -d
[ ] 6. Execute live email delivery test:
       - Request OTP for real test@vitstudent.ac.in account
       - Verify delivery latency (< 15 seconds)
       - Verify email arrives in Inbox (not Spam)
       - Confirm HTML formatting renders cleanly on mobile Gmail / Outlook
[ ] 7. Perform real mobile browser verification on staging HTTPS endpoint:
       - Test PWA install prompt on Android (Chrome) and iOS (Safari)
       - Test live GPS location tracking over HTTPS
       - Test Web Push notification permission prompt
[ ] 8. Review initial staging audit logs in Admin Console (/admin).
[ ] 9. Sign off for controlled pilot launch (50–100 initial student & faculty commuter cohort).
```

---

## 9. Conclusion

The VIT Chennai Carpooling application demonstrates exceptional technical maturity, comprehensive automated test coverage (650 passing tests), robust security controls, and strict institutional privacy boundaries. With the completion of the staging checklist above, the platform will be primed for a secure and seamless campus launch.

