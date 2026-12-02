# VIT Chennai Carpool Platform — Final Pre-Launch Readiness Audit Report

**Document Version:** 1.0.0  
**Audit Date:** November 9, 2026  
**Auditor:** Antigravity Autonomous Pre-Launch Readiness Team  
**Target Repository:** `@vit-carpool` (Monorepo v0.1.0)  
**Scope:** Complete End-to-End Application Readiness, Institutional Integration Dependencies, Production Configuration & Release Hygiene  
**Status Reference:** Preceded by `docs/SECURITY_REMEDIATION_REPORT.md` and `docs/SECURITY_REMEDIATION_VERIFICATION.md`  

---

## 1. Executive Summary

This final pre-launch readiness audit evaluates the operational gap between the currently verified local software stack and a live, unattended production deployment serving the students, faculty, and administrators of VIT Chennai.

The codebase has undergone deep functional verification (45/45 automated scenarios passed) and rigorous security hardening (all 6 audit findings SEC-01 through SEC-06 resolved and independently verified with 42/42 passing checks). Local static type analysis, integration suites (35 test suites, 637 tests), and monorepo production builds pass with zero defects.

However, **local test perfection must not be conflated with live institutional launch readiness**. A software system running on loopback interfaces (`127.0.0.1`) with development credentials cannot validate external network dependencies such as institutional Microsoft 365 spam filtering, mobile WebKit PWA push delivery, cloud storage IAM policies, and distributed rate limiting across container replicas.

---

## 2. Verified Capabilities

The following capabilities have been concretely proven through automated testing and live integration checks:

* **Authentication & Role Separation:**
  - Passwordless 6-digit email OTP generation with keyed HMAC-SHA256 verification and timing-safe comparison.
  - Strict institutional domain classification: `@vitstudent.ac.in` $\rightarrow$ `STUDENT`, `@vit.ac.in` $\rightarrow$ `FACULTY`.
  - Zero cross-cohort visibility: Students and Faculty cannot discover, observe, or book each other's rides.
  - Dedicated administrative 2FA authentication flow with failed-attempt lockout.
* **Session Lifecycle & Invalidation (SEC-06):**
  - RS256 token issuance with cryptographic signature validation.
  - Immediate server-side session invalidation on `POST /api/auth/logout`.
  - Revocation enforced consistently across REST endpoints (`SupabaseAuthGuard`) and WebSocket gateways (`TrackingAuthService`).
  - Concurrent token invalidation: all active tokens issued prior to logout are revoked.
  - Fresh re-authentication issues valid tokens while previously revoked tokens remain permanently rejected.
* **Input Validation & SSRF Hardening (SEC-03):**
  - Multi-layer push endpoint URL validation strictly enforcing `https:` and port 443.
  - Hard rejection of loopback (`127.0.0.1`), link-local metadata (`169.254.169.254`), private RFC 1918 IPs, localhost, lookalikes, and URL credentials.
  - Whitelist enforcement restricting push gateways to legitimate vendor hosts: `fcm.googleapis.com`, `*.push.apple.com`, `*.push.services.mozilla.com`, and `*.notify.windows.com`.
* **Transport Security & Information Shielding (SEC-04, SEC-05, SEC-01):**
  - Helmet middleware registered on Express adapter enforcing `nosniff`, `SAMEORIGIN`, `noopen`, `no-referrer`, and `Strict-Transport-Security`.
  - Express framework fingerprinting suppressed (`X-Powered-By` completely absent).
  - Swagger OpenAPI documentation mounted conditionally in non-production environments; suppressed in production (`NODE_ENV=production`).
  - Admin MFA challenge codes completely excluded from application logs.
* **Concurrency & Financial Integrity:**
  - PostgreSQL row-level locks (`SELECT ... FOR UPDATE`) prevent race conditions during booking approvals, seat decrements, and boarding OTP consumption.
  - Cab sharing dynamic fare splitting with material ($> 10\%$) vs non-material fare revision tracking and mandatory passenger acknowledgement gates.
* **Spatial Matching & Ride Discovery:**
  - PostGIS spatial indexing (`ST_DWithin`, `ST_DistanceSphere`, `LineString` corridor evaluation).
  - Geocoding and transit hub autocomplete ranking priority.

---

## 3. Remaining Blockers

The following items constitute genuine operational blockers that prevent immediate unattended production launch:

```mermaid
flowchart TD
    subgraph Pre-Launch Operational Blockers
        B1["Institutional Mail Gateway Quarantine<br/>(Personal Gmail SMTP vs Office 365)"]
        B2["iOS WebKit PWA Push Restriction<br/>(PushManager requires standalone PWA)"]
        B3["Single-Instance In-Memory Rate Limiting<br/>(Lacks distributed Redis state)"]
        B4["Local vs Remote S3 Storage<br/>(Verification documents stored on local disk)"]
        B5["Unprovisioned Cloud Infrastructure<br/>(AWS RDS PostGIS, ALB, TLS, DNS)"]
    end
```

### Blocker 1: Institutional Email Deliverability & SMTP Quotas (CRITICAL)
* **Current State:** The local application connects to personal Gmail SMTP (`smtp.gmail.com:465`) using a single personal Gmail address (`vitcarpool.app@gmail.com`) and an application password.
* **The Problem:**
  1. VIT Chennai institutional mailboxes (`@vitstudent.ac.in` and `@vit.ac.in`) are hosted on Microsoft Exchange Online / Office 365 with Microsoft Defender for Office 365 spam filtering.
  2. Automated high-velocity emails dispatched from an unverified `@gmail.com` address will be flagged as bulk unauthenticated traffic, causing verification emails to land in the **Junk Email** folder or be quarantined at the tenant gateway.
  3. Because OTP codes expire in **5 minutes**, any gateway filtering delay prevents students and faculty from logging in.
  4. Free Gmail accounts impose an absolute sending limit of 500 emails/24-hour rolling window. A launch on campus with hundreds of initial signups will exhaust this quota within hours, causing a complete authentication outage (`HTTP 502 Bad Gateway`).
* **Resolution Requirement:** Provision AWS Simple Email Service (SES) or dedicated transactional email relay in Mumbai (`ap-south-1`) with a verified domain (e.g. `auth.vitcarpool.app`), configure 2048-bit DKIM, SPF (`v=spf1 include:amazonses.com ~all`), and strict DMARC (`p=quarantine`).

### Blocker 2: iOS WebKit Web Push Delivery Constraints (HIGH)
* **Current State:** Browser Web Push is implemented via VAPID and Service Worker (`/sw.js`).
* **The Problem:**
  1. On Apple iOS (iPhone/iPad), Web Push is **not supported in standard mobile Safari browser tabs**.
  2. Web Push on iOS requires the user to manually install the website to their Home Screen as a Progressive Web App (PWA) via *"Add to Home Screen"*, and requires a valid web manifest (`manifest.json` with `display: standalone`).
  3. If a student uses Safari on iOS without adding to the Home Screen, `navigator.serviceWorker` or `PushManager` throws a runtime error or returns `undefined`, silently skipping push registration.
* **Resolution Requirement:** Add PWA onboarding banners explaining *"Add to Home Screen to enable ride notifications"* specifically for iOS WebKit user-agents, and ensure fallback in-app notifications and Socket.IO alerts remain primary.

### Blocker 3: In-Memory Authentication Rate Limiting in Multi-Replica Deployments (MEDIUM)
* **Current State:** `AuthRateLimiterGuard` and `LocationRateLimiterGuard` utilize an in-memory process-local sliding window map (`Map<string, RateLimitRecord>`).
* **The Problem:**
  1. If the API is horizontally scaled to 2 or more container replicas behind an Application Load Balancer (ALB), each replica maintains its own isolated memory map.
  2. An attacker can distribute brute-force OTP attempts across replicas, effectively multiplying the allowed request threshold by the replica count.
* **Resolution Requirement:** In staging/production, configure ALB sticky sessions or deploy a distributed Redis cache with `@nestjs/throttler` (or configure rate limiting at the Cloudflare / AWS WAF edge).

### Blocker 4: Verification Document Storage on Local Filesystem (HIGH)
* **Current State:** `STORAGE_PROVIDER` is currently set to `local`. Uploaded student ID cards, vehicle registration certificates, and user avatars are written to local disk (`apps/api/uploads/`).
* **The Problem:**
  1. Ephemeral cloud containers (e.g., AWS ECS Fargate, Kubernetes) wipe local disk storage upon container restart or deployment update. Any stored student ID documents or vehicle photos would be permanently lost.
  2. Multi-replica deployments cannot share local disk directories, leading to HTTP 404 errors when a document request hits a container replica different from the one that received the upload.
* **Resolution Requirement:** Configure `STORAGE_PROVIDER=s3`, provision an encrypted private AWS S3 bucket in `ap-south-1` with S3 Block Public Access enabled, and utilize short-lived presigned URLs (`S3_PRESIGNED_URL_EXPIRES_IN_SECONDS=900`) for document reviews.

---

## 4. Required Manual Tests Prior to Public Launch

The following manual tests cannot be automated hermetically and must be executed in a live staging environment:

1. **Real Institutional Inbox Transit Verification:**
   - [ ] Dispatch an OTP to a live student inbox (`<regno>@vitstudent.ac.in`).
   - [ ] Confirm delivery arrives in the primary **Inbox** (not Junk/Spam).
   - [ ] Measure delivery transit latency (must arrive within $< 15$ seconds; OTP window is 300 seconds).
   - [ ] Repeat test for a faculty inbox (`<name>@vit.ac.in`).
2. **Physical Smartphone Web Push Verification:**
   - [ ] **Android (Chrome):** Subscribe to push, lock screen, trigger ride proximity alert, confirm heads-up notification banner appears.
   - [ ] **iOS (Safari PWA):** Install to Home Screen via Add to Home Screen, grant notification permission, trigger passenger booking confirmation, verify notification banner.
   - [ ] **Desktop (Firefox & Chrome):** Confirm click on push notification focuses or opens the relevant booking conversation tab.
3. **Database Migration Pipeline Test:**
   - [ ] Execute `pnpm --filter @vit-carpool/db prisma migrate deploy` on a fresh AWS RDS PostgreSQL 16 + PostGIS staging instance.
   - [ ] Confirm all 21 migrations apply cleanly in sequential order without shadow database friction.
4. **Proxy Header & IP Extraction Test:**
   - [ ] Deploy behind Caddy / Cloudflare reverse proxy with `TRUST_PROXY=1`.
   - [ ] Send custom `X-Forwarded-For: 203.0.113.195` from external client; confirm API logs client IP as genuine client IP and rate limits appropriately.
5. **Mapbox Routing & Detour Verification:**
   - [ ] Verify live Mapbox API token against Chennai transit corridors (Tambaram, Vandalur, Kelambakkam, Guindy, Airport).
   - [ ] Verify pickup detour calculations and ETA estimations under real traffic conditions.

---

## 5. Production Environment Checklist

The following environment variables must be populated in the production secret store (e.g., AWS SSM Parameter Store / Secrets Manager):

| Environment Variable | Required Value / Format | Verified in Code | Sensitivity | Production Status |
|---|---|---|---|---|
| `NODE_ENV` | `production` | Yes (`env.validation.ts`) | Low | Configured in template |
| `PORT` | `3000` | Yes | Low | Ready |
| `DATABASE_URL` | `postgresql://user:pass@rds-host:5432/db?sslmode=require&connection_limit=15` | Yes | **HIGH** | Needs Staging RDS |
| `CORS_ORIGIN` | `https://vitcarpool.app,https://www.vitcarpool.app` | Yes | Medium | Needs Domain Registration |
| `TRUST_PROXY` | `1` (single proxy hop behind Caddy/Cloudflare) | Yes | Medium | Configured in template |
| `JWT_PRIVATE_KEY` | 2048-bit RSA Private Key PEM (Base64 or escaped `\n`) | Yes | **CRITICAL** | Needs Keypair Generation |
| `JWT_PUBLIC_KEY` | 2048-bit RSA Public Key PEM | Yes | High | Needs Keypair Generation |
| `JWT_KEY_ID` | `vit-carpool-jwt-key-prod-1` | Yes | Low | Ready |
| `JWT_ISSUER` | `https://api.vitcarpool.app/auth/v1` | Yes | Low | Needs Domain |
| `JWT_AUDIENCE` | `authenticated` | Yes | Low | Ready |
| `JWT_TEST_MODE` | `false` (Zod strictly forbids `true` in production) | Yes | Low | Enforced by Validator |
| `OTP_HMAC_SECRET` | 64-character hex string (`openssl rand -hex 32`) | Yes | **CRITICAL** | Enforced $\ge 16$ chars |
| `LOCATION_PROVIDER` | `mapbox` (Zod strictly forbids `mock` in production) | Yes | Low | Enforced by Validator |
| `MAPBOX_ACCESS_TOKEN` | Public Mapbox token (`pk.eyJ1...`) | Yes | Medium | Configured |
| `STORAGE_PROVIDER` | `s3` (local storage forbidden in multi-replica) | Yes | Low | Needs S3 Bucket |
| `S3_BUCKET_NAME` | Dedicated S3 bucket name (e.g. `vit-carpool-prod-uploads`) | Yes | Low | Needs Bucket |
| `S3_REGION` | `ap-south-1` (Mumbai) | Yes | Low | Ready |
| `SMTP_HOST` | `email-smtp.ap-south-1.amazonaws.com` (AWS SES) | Yes | Low | Needs SES Setup |
| `SMTP_PORT` | `465` | Yes | Low | Ready |
| `SMTP_SECURE` | `true` | Yes | Low | Ready |
| `SMTP_USER` | AWS SES SMTP Username | Yes | **HIGH** | Needs SES Setup |
| `SMTP_PASS` | AWS SES SMTP Password | Yes | **CRITICAL** | Needs SES Setup |
| `SMTP_FROM` | `"VIT Carpool <noreply@vitcarpool.app>"` | Yes | Low | Needs Domain Verification |
| `VAPID_PUBLIC_KEY` | NIST P-256 base64 VAPID public key | Yes | Low | Configured |
| `VAPID_PRIVATE_KEY` | NIST P-256 base64 VAPID private key | Yes | **HIGH** | Configured |
| `VAPID_SUBJECT` | `"mailto:support@vitcarpool.app"` | Yes | Low | Ready |

---

## 6. Database and Migration Readiness

### 6.1 Migration History Audit (All 21 Applied)
All 21 Prisma migrations have been verified against development and test databases:
1. `0_init_foundation` (PostGIS extension, core health records)
2. `20261024115238_identity_and_verification` (Users, audiences, verification requests)
3. `20261024134709_add_vehicles` (Host vehicle registrations)
4. `20261024160000_add_rides` (Rides and driver associations)
5. `20261025143000_add_bookings` (Passenger booking lifecycle)
6. `20261025170000_add_ride_spatial_coordinates` (PostGIS point geometries and spatial indexes)
7. `20261027131000_add_chat_and_ratings` (Booking-specific messaging and driver ratings)
8. `20261027190000_add_idempotency_keys` (Financial and booking mutation replay prevention)
9. `20261028000000_add_otp_verifications` (Passwordless authentication verifier table)
10. `20261028120000_add_recurring_commutes` (Weekly commute recurrence templates)
11. `20261028140000_add_ride_alerts_and_notifications` (Commuter spatial alert criteria)
12. `20261028160000_add_trust_safety_and_moderation` (Incident reporting, user blocking, audit trail)
13. `20261101210000_add_realtime_tracking_and_boarding` (GPS telemetry, tracking sessions)
14. `20261102010000_add_proximity_notifications_and_missed_status` (Proximity thresholds, missed state)
15. `20261102180000_add_secure_boarding_otp` (HMAC-SHA256 boarding OTP and AES-256-GCM storage)
16. `20261102200000_add_user_avatar_and_vehicle_image` (Image path references)
17. `20261103190000_add_admin_rbac_and_operations` (Administrative RBAC roles and moderation notes)
18. `20261108130000_add_route_geometry_foundation` (LineString route geometries)
19. `20261108150000_add_cab_sharing_foundation` (Cab share details, dynamic fare calculation)
20. `20261108160000_fix_cab_fare_ack_unique_constraint` (Unique constraint on fare acknowledgements)
21. `20261109153000_add_user_invalidated_before` (Server-side JWT invalidation column on `users`)

### 6.2 Production Migration Execution Rules
* In staging and production, migrations **MUST ONLY** be executed via:
  ```bash
  pnpm --filter @vit-carpool/db prisma migrate deploy
  ```
* Commands `prisma db push` and `prisma migrate reset` are **strictly forbidden** in staging and production pipelines.

### 6.3 Backup, Recovery & Rollback Checklist
* **Automated Daily Backups:** RDS automated snapshot retention set to $\ge 14$ days with Point-In-Time-Recovery (PITR) enabled (5-minute granularity).
* **Pre-Deployment Snapshots:** CI/CD pipeline must trigger a manual RDS snapshot (`aws rds create-db-snapshot`) before running `prisma migrate deploy`.
* **Rollback Plan:** PostgreSQL DDL is transactional. If a migration fails during deployment, the transaction automatically rolls back. If a breaking schema change needs reversal post-deployment, a forward-fixing migration must be applied.

---

## 7. Repository and Release Hygiene

1. **Secrets & `.env` Tracking:**
   - `.gitignore` explicitly excludes `.env`, `.env.local`, and `.env.*.local`.
   - Live git inspection confirms `.env` is untracked and has never been committed.
   - `.env.example` contains purely sanitised placeholders with zero sensitive keys.
2. **Repository Tooling Scripts:**
   - `scripts/verify-security-remediation.ts`: Contains non-destructive independent verification logic. Retained as an automated staging validation script.
   - `scripts/run-functional-qa-audit.js`: Contains 45-scenario integration testing logic. Retained for CI/CD pre-flight pipeline checks.
3. **Artifact Cleanup:**
   - Zero temporary `.tmp`, `.log`, or scratch files are tracked in version control.
   - Build outputs (`dist/`) in all workspace projects are correctly ignored.

---

## 8. Final Regression Results

* **TypeScript Typecheck:**
  `pnpm typecheck` passed with **0 errors** across all 5 workspace projects (`@vit-carpool/contracts`, `@vit-carpool/db`, `@vit-carpool/api`, `@vit-carpool/web`).
* **Automated E2E Suites:**
  All 35 backend test suites passed (**637 tests passed, 0 failed**).
* **Production Build:**
  `pnpm build` completed with **0 errors** across all packages, generating optimized Vite production bundles (`apps/web/dist`) and compiled NestJS API bundles (`apps/api/dist`).
* **Functional Integration Audit:**
  `node scripts/run-functional-qa-audit.js` passed with **45/45 scenarios passing (0 defects)**.

---

## 9. Release Risks Ranked

| Severity | Risk Description | Likelihood | Impact | Mitigation Strategy |
|---|---|---|---|---|
| **CRITICAL** | **Institutional Email Gateway Rejection / Daily Sending Quota Exhaustion** | High (if launched with personal Gmail SMTP) | Critical (Complete user onboarding lockout) | Switch to AWS SES with custom domain SPF/DKIM/DMARC in staging before opening signups. |
| **HIGH** | **iOS WebKit PWA Push Notification Failure** | High | Medium (Missed ride proximity alerts on iPhone) | Provide clear PWA installation UI prompt ("Add to Home Screen"); rely on Socket.IO as primary in-app alert. |
| **HIGH** | **Ephemeral Disk Storage Loss for ID Verification Documents** | High (if deployed to ECS/Fargate without S3) | High (Loss of compliance documents) | Switch `STORAGE_PROVIDER=s3` and assign IAM bucket permissions prior to production traffic. |
| **MEDIUM** | **Single-Instance Rate Limiting Bypassed in Multi-Replica Deployment** | Medium | Medium (Distributed brute force) | Deploy Redis for `@nestjs/throttler` or configure Cloudflare / AWS WAF edge rate limits. |
| **LOW** | **Mapbox Quota Exhaustion During Peak Search Bursts** | Low | Low (Fallback to campus corridor heuristic) | Existing corridor fallback heuristic activates automatically if Mapbox rate limits. |

---

## 10. Final Pre-Launch Readiness Verdict

### **VERDICT: B. READY FOR CONTROLLED STAGING**

### Justification:
1. **Why Not "NOT READY"?**  
   The application codebase is exceptionally complete, functionally verified across all 17 domains, hardened against all 6 security vulnerabilities, and builds cleanly with 0 type errors and 637 passing automated tests.
2. **Why Not "READY FOR PRODUCTION RELEASE"?**  
   Physical institutional dependencies (AWS SES transactional email delivery to real `@vitstudent.ac.in` inboxes, AWS S3 document bucket provisioning, custom domain DNS/TLS, and iOS PWA push verification) cannot be validated on localhost and must be tested in a controlled staging environment before exposing the platform to the student body.
3. **Approval:**  
   The platform is **fully approved for deployment to a private, controlled staging environment** to conduct physical institutional inbox and smartphone push testing.

