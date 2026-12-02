# Stage 5B: Production Configuration Readiness Review Report

**Project:** VIT Chennai Carpool Platform  
**Target Environment:** AWS EC2 Staging Instance (`t4g.small`, `i-05f093ca0e4468d34`)  
**Database:** AWS RDS PostgreSQL 16.15 + PostGIS 3.4.6 (`vit-carpool-prod-db`, private subnet)  
**Region:** `ap-southeast-2` (Sydney)  
**Review Date:** November 11, 2026  
**Scope:** Comprehensive Read-Only Audit of Remaining Production Configurations  

---

## Executive Summary

Stage 5B evaluated the configuration and operational readiness of all remaining platform workflows ahead of public launch. Because custom domain acquisition is postponed and the application must remain strictly private, this review audited code implementations, environment variable dependencies, private HTTPS strategies, Gmail SMTP vs. AWS SES alternatives, and AWS cost trajectories.

### Readiness Matrix Summary

| Domain / Subsystem | Implementation Status | Readiness Rating | Production Blocker? |
| :--- | :--- | :--- | :--- |
| **1. Email OTP & SMTP** | Gmail SMTP / Nodemailer fully implemented with 6-digit cryptographic challenge | **PARTIAL** (Works immediately with Gmail App Password without domain; SES blocked) | **No** (Gmail SMTP unblocks pilot without domain) |
| **2. Admin MFA** | Salted HMAC-SHA256 challenge with 5-attempt brute-force lockout & audit logs | **PASS** (Cryptographic email challenge verified; TOTP not implemented) | **No** (Existing challenge MFA is fully functional) |
| **3. Web Push Notifications** | VAPID service & frontend service worker (`sw.js`) implemented | **PARTIAL** (Requires VAPID keypair generation and Secure Context `https://`) | **Yes** (For background browser notifications) |
| **4. Real-Time GPS Tracking** | Socket.IO gateway (`/tracking`) + REST telemetry bridge + PostGIS ring buffer | **PASS** (Code & single-client verified; dual-client live testing pending) | **No** (Fully operational on staging) |
| **5. Recurring Commutes** | Immediate rolling generation + in-process hourly background materialization | **PASS** (Fully automated; no external cron or workers required) | **No** (Fully operational on staging) |
| **6. HTTPS & Private Access** | Caddy reverse proxy configured for Cloudflare Strict TLS & local loopbacks | **PARTIAL** (Public ACME blocked without domain; Caddy `tls internal` available) | **Yes** (For public traffic; No for private testing) |
| **7. AWS Security & Costs** | Single EC2 + RDS in private VPC without expensive NAT Gateways | **PASS** (Current baseline ~$36.41/mo; incremental launch cost $\le \$1.50/mo$) | **No** (Budget compliant) |

---

## 1. Email OTP and SMTP Configuration

### Codebase & Transporter Inspection
- **Implementation File:** `apps/api/src/modules/auth/email.service.ts`
- **Engine:** Nodemailer wrapping a persistent SMTP transport.
- **Trigger Points:**
  - Student & Faculty authentication: `AuthService.sendOtp(dto)`
  - Dedicated admin challenge: `AdminAuthService.login(email)`

### Operational Specifications
- **Code Format:** 6-digit cryptographic integer (`crypto.randomInt(100000, 1000000)`).
- **Expiration Window:** Exactly 5 minutes (`OTP_EXPIRY_MS = 5 * 60 * 1000`).
- **Cooldown Interval:** 30 seconds (`OTP_COOLDOWN_MS = 30 * 1000`).
- **Max Failed Attempts:** 5 attempts (`MAX_FAILED_ATTEMPTS = 5`).
- **Replay Protection:** Upserting a new request atomically resets attempt counters and overwrites the prior salt/hash. The record is permanently deleted upon successful verification or 5th failure.
- **Timing-Safe Comparison:** `crypto.timingSafeEqual` prevents timing side-channel attacks on hashes.

### Email Delivery Without Custom Domain
- **Gmail SMTP Viability:** **YES.** Real emails can be dispatched immediately to institutional `@vitstudent.ac.in` and `@vit.ac.in` accounts using a standard Google Workspace or `@gmail.com` account configured with a Google App Password.
- **Domain Independence:** Google handles SPF, DKIM, and DMARC alignment on its own mail transfer agents (`smtp.gmail.com:465`). No Route 53 records or domain purchases are required.
- **AWS SES Alternative Comparison:**
  - *SES Requirements:* Requires domain ownership verification (DNS TXT record), DKIM setup (3 CNAME records), and an AWS support ticket to exit the SES sandbox.
  - *Recommendation:* Utilize Gmail SMTP for private staging and initial pilot; transition to AWS SES when the custom domain is acquired.

### Missing Environment Variables (Names Only)
- `SMTP_USER`
- `SMTP_PASS`
- `SMTP_HOST` (defaults to `smtp.gmail.com`)
- `SMTP_PORT` (defaults to `465`)
- `SMTP_SECURE` (defaults to `true`)
- `SMTP_FROM`

---

## 2. Admin Multi-Factor Authentication (MFA)

### Implementation Audit
- **Controller & Service:** `apps/api/src/modules/admin/admin-auth.controller.ts` and `admin-auth.service.ts`.
- **Mechanism:** Cryptographically salted HMAC-SHA256 challenge codes (`admin_mfa`).
- **Delivery Path:** Dispatched to the administrative email address via `EmailService.sendOtpEmail` and recorded in `audit_logs` as `ADMIN_LOGIN_CHALLENGE_DISPATCHED`.

### Security Invariants & Lockout Controls
- **Challenge Lifetime:** 5 minutes (`OTP_EXPIRY_MS = 5 * 60 * 1000`).
- **Cooldown Period:** 15 seconds.
- **Brute-Force Lockout:** Enforces a maximum of 5 failed attempts. On the 5th failed attempt:
  - The challenge record is purged from `otp_verifications`.
  - The request throws `400 Bad Request` (`Too many failed MFA verification attempts. Challenge has been invalidated`).
  - An audit event `ADMIN_LOGIN_MFA_FAILED` is logged with remaining attempts.
- **Enforcement on Admin Operations:**
  - All administrative routes in `AdminController` are guarded by `@UseGuards(AdminPermissionsGuard)` at the controller level.
  - Non-admin or unverified tokens receive `403 Forbidden` (`ADMIN_PRIVILEGES_REQUIRED`).
  - Elevated session tokens are issued only after `verifyMfa` succeeds and updates `user.adminMfaVerifiedAt`.

### TOTP Authenticator (RFC 6238 / QR Code) Gap Analysis
- **Status:** **NOT IMPLEMENTED.**
- The codebase currently implements **email/database challenge MFA**, not RFC 6238 Time-based One-Time Passwords (e.g. Google Authenticator / Microsoft Authenticator).
- *Implementation Effort for TOTP:* Adding QR code / authenticator app support would require adding `totpSecret`, `mfaEnabled`, and `backupCodes` to the `User` Prisma model, integrating `otplib` or `speakeasy`, and adding setup/enrollment endpoints. The current email challenge MFA fulfills multi-factor security requirements without requiring immediate schema alterations.

---

## 3. Web Push Notifications

### Configuration & Key Inspection
- **Service File:** `apps/api/src/modules/notifications/web-push.service.ts`
- **Library:** `web-push` (Node.js VAPID implementation).
- **Service Worker File:** `apps/web/public/sw.js` (listening to `push` and `notificationclick` events).

### Subscription Persistence & Pruning
- Subscriptions are persisted in the `web_push_subscriptions` table (`userId`, `endpoint`, `p256dh`, `auth`).
- **Dead Token Pruning:** Automatic pruning of dead/unsubscribed endpoints when push gateways return HTTP 404 or 410 Gone.
- **Endpoint Security:** Validated against approved browser push gateway domains (Google FCM, Mozilla autopush, Apple Web Push) to prevent server-side request forgery (SSRF).

### Missing Environment Variables & Generation Steps
To activate Web Push:
1. Generate VAPID keypair:
   ```bash
   npx web-push generate-vapid-keys
   ```
2. Required environment variables (Names only):
   - `VAPID_PUBLIC_KEY`
   - `VAPID_PRIVATE_KEY`
   - `VAPID_SUBJECT` (e.g. `mailto:vitcarpool.app@gmail.com`)

### Browser Secure Context Requirements
- **HTTPS Enforcement:** Modern browsers (Chrome, Safari, Firefox) restrict `PushManager.subscribe()` and service worker registration exclusively to Secure Contexts (`https://` or `localhost`).
- Background push alerts cannot be delivered to client device trays over non-secure HTTP. In-app database notifications work independently over standard API polling.

---

## 4. Real-Time GPS Tracking

### Architecture & WebSocket Inspection
- **Gateway:** `apps/api/src/modules/tracking/tracking.gateway.ts` (`namespace: '/tracking'`).
- **REST Bridge:** `apps/api/src/modules/tracking/tracking.controller.ts`.
- **Service Engine:** `apps/api/src/modules/tracking/tracking.service.ts`.

### Security, Isolation & Telemetry Invariants
- **Authentication:** `TrackingAuthService.authenticateToken` validates RS256 JWTs extracted from `client.handshake.auth.token` or headers.
- **Room Isolation:** Clients join room `ride:${rideId}:tracking`.
- **Authorization Guard:** `authorizeTrackingAccess(user, rideId)` strictly blocks non-participants with `403 Forbidden`. Only the confirmed driver and confirmed passengers can join the tracking room.
- **Broadcast Pipeline:** Driver location updates trigger `location_updated` broadcasts to the isolated ride room, delivering updated coordinates and passenger ETAs.
- **Proximity Triggers:** Automatically emits `passenger_approaching` and `driver_stopped_near_pickup` when GPS coordinates intersect pickup thresholds.
- **Stale Telemetry Handling:** If no coordinate update is received within 30 seconds (`staleThresholdMs = 30000`), the tracking session is marked `STALE`.
- **Snapshot Ring Buffer:** Maintains a ring buffer of the latest 20 coordinates in PostgreSQL; records older than 24 hours are pruned automatically.
- **Two-Client Testing Distinction:** Stage 4C and 5A verified Socket.IO handshakes, authorization rejections, and location updates from a single client. Real-time visual map streaming between two concurrent moving clients requires interactive browser sessions over HTTPS.

---

## 5. Recurring Ride Scheduling

### Mechanism & Scheduler Inspection
- **Controller & Service:** `apps/api/src/modules/recurring-commutes/recurring-commutes.controller.ts` and `recurring-commutes.service.ts`.
- **Scheduler Service:** `apps/api/src/modules/recurring-commutes/recurring-commutes.scheduler.service.ts`.

### Automation vs. Worker Requirements
- **Zero External Workers Required:** The platform does NOT require an external cron daemon, Celery worker, or AWS EventBridge scheduler.
- **Dual Trigger Architecture:**
  1. *Immediate On-Demand Materialization:* Calling `POST /api/recurring-commutes` materializes the next 14 days of ride instances immediately during the API transaction.
  2. *In-Process Background Interval:* `RecurringCommuteSchedulerService` runs an hourly interval (`intervalMs = 3600000`) inside the NestJS process, rolling the 14-day horizon forward automatically.
- **Timezone Alignment:** All schedule dates and weekdays are calculated in Indian Standard Time (`Asia/Kolkata`, `+05:30`).
- **Concurrency & Duplicate Prevention:** `isRunning` locks prevent overlapping runs on the same instance; database compound lookups guarantee that existing occurrences for a given calendar date are skipped without duplicating rides.

---

## 6. HTTPS and Private Access Strategies

### Current Caddy Edge Configuration
- **File:** `Caddyfile`
- **Reverse Proxy Routing:**
  - `/api*`, `/health`, `/uploads*` $\rightarrow$ `api:3000`
  - `/socket.io*`, `/tracking*` $\rightarrow$ `api:3000` (WebSocket sticky streaming)
  - `/*` $\rightarrow$ `web:8080` (React Vite SPA)

### HTTPS Options Without Purchasing a Custom Domain

| Strategy | Feasibility | Security / Private Invariant | Certificate Source |
| :--- | :--- | :--- | :--- |
| **Option A: Caddy Internal CA (`tls internal`)** | **HIGH (Recommended for Staging)** | 100% Private; zero public ports opened. Access via SSM port forwarding (`https://localhost:8443`). | Self-signed / Caddy Local CA |
| **Option B: AWS EC2 Public DNS** (`*.compute.amazonaws.com`) | **LOW / BLOCKED** | Requires opening public port 80/443 for ACME HTTP-01 challenge. Let's Encrypt rate limits apply on AWS PSL domains. | Let's Encrypt (Violates privacy rule) |
| **Option C: Cloudflare Tunnel (`cloudflared`)** | **MEDIUM** | Outbound tunnel only; zero open inbound ports. However, requires an existing domain on Cloudflare. | Cloudflare Universal Edge SSL |
| **Option D: Custom Domain (Postponed)** | **HIGH (Target for Launch)** | Full Strict SSL through Cloudflare Proxy or Caddy ACME. | Let's Encrypt / Cloudflare Edge |

### Recommendation
For the current private phase:
Maintain private SSM loopback access. If browser Secure Context testing is needed for Web Push or WebSockets, configure Caddy with `tls internal` to serve HTTPS locally without purchasing a domain or exposing public ports.

---

## 7. AWS Security, Resource Utilization and Cost Projections

### Active AWS Staging Inventory (`ap-southeast-2`)

| Resource | Identifier / Type | Operating Specifications | Current Monthly Cost |
| :--- | :--- | :--- | :--- |
| **EC2 Compute** | `i-05f093ca0e4468d34` (`t4g.small`) | 2 vCPU, 2 GB RAM, AL2023 ARM64 Graviton2 | ~$15.55 |
| **EC2 Root EBS** | 30 GB gp3 | OS + Docker container layers (11% utilized) | ~$2.88 |
| **RDS Database** | `vit-carpool-prod-db` (`db.t4g.micro`) | PostgreSQL 16.15 + PostGIS 3.4.6, 20 GB gp3 | ~$17.88 |
| **RDS Snapshots** | `vit-carpool-pre-prisma-migrations-20261111` | On-demand manual snapshot (~1 GB storage) | ~$0.10 |
| **VPC & Networking** | `vpc-01bf8a604feab9c7e` | Private subnets, SSM endpoints, **Zero NAT Gateways** | $0.00 |
| **IAM Security** | `VITCarpoolEC2RuntimeRole` | Restricted runtime parameter access, zero master DB credentials | $0.00 |
| **TOTAL** | — | — | **~$36.41 / month** (~$1.20 / day) |

### Incremental Costs for Production Launch
- **AWS SES (Transactional Emails):** Free tier includes 62,000 emails/month sent from EC2; $0.10 per 1,000 thereafter ($\approx \$0.10–\$1.00 / month$).
- **Cloudflare (DNS, WAF, SSL, CDN):** Free tier ($0.00 / month).
- **Domain Registration (When acquired):** ~$10–$14 / year ($\approx \$1.00 / month$).
- **Projected Total Production Run-Rate:** **~$38.50 / month** (within the \$45.00/month project budget constraint).

---

## 8. Recommended Implementation Order

To maintain stability and adhere to safety constraints, execute the remaining configuration in the following sequenced gates:

```mermaid
flowchart TD
    G1["Gate 1: Configure Gmail SMTP Credentials in SSM<br>(Enables real OTP delivery without custom domain)"]
    G2["Gate 2: Generate VAPID Keypair for Web Push<br>(Enables browser push notification subsystem)"]
    G3["Gate 3: Optional Caddy 'tls internal' Private HTTPS<br>(Enables Secure Context testing over SSM port forwarding)"]
    G4["Gate 4: Domain Purchase & Cloudflare DNS Setup<br>(Postponed — Triggered upon launch authorization)"]
    G5["Gate 5: AWS SES Verification & Public Launch<br>(Final cutover to institutional SES delivery)"]

    G1 --> G2 --> G3 --> G4 --> G5
```

---

## 9. Production Blockers Summary

1. **Email Delivery Configuration:** Setting `SMTP_USER` and `SMTP_PASS` in SSM parameters is required before real users can receive OTP verification emails.
2. **Web Push VAPID Keys:** Setting `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` is required for push notification generation.
3. **Public Domain & SSL:** Domain purchase, Cloudflare DNS, and public HTTPS remain postponed per user instruction.

---

## 10. Go / No-Go Recommendation for Next Stage

### **RECOMMENDATION: GO FOR STAGE 5C (PRIVATE CONFIGURATION ENRICHMENT & GMAIL SMTP SETUP)**

- **Rationale:** 
  1. Real email delivery to `@vitstudent.ac.in` and `@vit.ac.in` accounts can be activated immediately via Gmail SMTP without spending money on a domain or modifying AWS infrastructure.
  2. VAPID keys can be generated offline and injected via SSM without public exposure.
  3. The platform remains 100% private and protected behind AWS SSM and Cloudflare IP firewalls.
- **Action Required:** Await user authorization to provide SMTP credentials and generate VAPID keys.

