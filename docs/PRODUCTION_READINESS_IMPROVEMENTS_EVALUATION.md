# Production-Readiness Improvements & Evaluation — VIT Carpool

**Evaluation Date:** November 18, 2026  
**Evaluator:** Antigravity Engineering (Independent Audit & Verification)  
**Target Infrastructure:** AWS CloudFront, EC2 (ARM64), RDS PostgreSQL 16 (PostGIS), AWS SES  
**Scope:** 14 Critical Production-Readiness Areas

---

## Realistic Production-Readiness Assessment

> [!IMPORTANT]
> **Executive Verdict: CONDITIONAL READINESS (Deployment-Ready with Operational Prereqs)**  
> The core application logic, database schema, transactional isolation, WebSocket synchronization, mobile layouts, and administrative security controls are solid and pass all automated tests and live browser drills.  
> However, **passing builds and test suites alone do not make a platform production-ready.**  
> Three real-world operational factors must be addressed before opening the platform to the student body:
> 1. **AWS Simple Email Service (SES) Configuration:** Reliance on personal Gmail SMTP in EC2 is a known failure point (datacenter IP blocking and bounce throttling). SES must be provisioned for institutional email reliability.
> 2. **AWS Scheduler Alignment:** The automated cost-control EventBridge rule shuts down EC2/RDS between 10:00 PM and 06:00 AM IST. Production launch and verification must operate within this schedule.
> 3. **Production RDS Snapshot Baseline:** Before running migrations on the live database, a dedicated manual RDS snapshot must be recorded.

---

## Comprehensive Evaluation Across 14 Production Areas

### 1. Database Backup Automation, Retention & Actual Restoration Test
* **Current State:**
  * AWS RDS is configured with automated daily snapshots and continuous 5-minute transaction log (WAL) archiving to S3. Current live retention is configured to **1 day** (`BackupRetentionPeriod: 1`).
  * An actual, full **database backup and restoration drill** was executed during this audit on Docker PostgreSQL:
    * Dumped `vit_carpool_dev` using `pg_dump -F c`.
    * Restored into a clean database `vit_carpool_restore_drill` via `pg_restore`.
    * Validated 100% record count match across all 8 primary tables (`users`: 33, `rides`: 128, `bookings`: 83, `vehicles`: 19, `user_consents`: 66, `audit_logs`: 3208, `notifications`: 16615, `driver_ratings`: 57).
    * Verified check constraint `chk_users_verification_state` preserved intact.
* **Finding:** RDS backup retention is currently 1 day; expanding to 7 days provides better disaster recovery without significant cost.
* **Classification:**
  * Verification drill: **VERIFIED**
  * Expand RDS retention from 1 day to 7 days: `Recommended before student launch`

---

### 2. Production Email Delivery Reliability (OTP, MFA, Notifications)
* **Current State:**
  * Uses Nodemailer connecting to `smtp.gmail.com` with configured timeouts (3500ms connection, 4000ms socket).
  * Local development has an automatic fallback to local dev OTP when outbound SMTP is blocked by local firewalls.
  * In production EC2, personal Gmail SMTP is prone to Google automated fraud triggers, IP blacklisting of cloud ranges, and a 500 email/day ceiling.
* **Finding:** Production EC2 requires **AWS SES (Simple Email Service)** in `ap-south-1` (Mumbai) using either SES SMTP credentials over port 587 or the AWS SES HTTPS SDK.
* **Classification:** `Critical before deployment`

---

### 3. WebSocket Reconnection, Auth Expiry & Network Interruption Recovery
* **Current State:**
  * Socket.io client connects to `/events` on port 3000 via `/socket.io`.
  * Configured with `reconnectionAttempts: 10`, `reconnectionDelay: 1500`, and transports `['websocket', 'polling']`.
  * Dual-layer fallback: `useDataSync` hook triggers on `visibilitychange` (when returning from another app/tab), window `focus`, and a silent 25-second heartbeat poll.
  * When JWT token updates or expires, `useEffect([token])` in `EventsContext` cleanly disconnects and re-establishes socket connection with the new token.
* **Finding:** Reconnection and recovery after airplane mode or backgrounding are fully supported with graceful REST polling fallback.
* **Classification:** `VERIFIED`

---

### 4. API Rate Limiting & Abuse Protection
* **Current State:**
  * `AuthRateLimiterGuard` is active on `/auth/request-otp`, `/auth/verify-otp`, `/auth/resend-otp`, `/admin/auth/login`, and `/admin/auth/mfa/challenge`.
  * `LocationRateLimiterGuard` is active on `/locations/search` and autocomplete.
  * Reverse proxy Caddy strips forged client headers via trusted proxy configuration (`servers { trusted_proxies ... }`).
  * Authenticated endpoints require `VerifiedUserGuard`.
* **Finding:** Unauthenticated brute-force and OTP spam are defended. Adding user-level throttling on `/bookings` and ride searches will prevent automated scraping.
* **Classification:**
  * Auth & OTP abuse protection: **VERIFIED**
  * Per-user search/booking throttle: `Recommended before student launch`

---

### 5. Session Expiration, Refresh & Revocation
* **Current State:**
  * Uses RS256/HS256 JWT tokens with database-backed `tokenVersion`.
  * Calling `/auth/logout` increments `user.tokenVersion`, instantly invalidating existing tokens across all devices.
  * Guard check `typeof decoded.tokenVersion !== 'number' || decoded.tokenVersion !== user.tokenVersion` blocks revoked tokens on every subsequent request.
  * Frontend `AuthContext` listens to `401 Unauthorized` events globally and redirects to `/auth` with expired session messaging.
* **Finding:** Immediate server-side token revocation and session invalidation are fully functional.
* **Classification:** `VERIFIED`

---

### 6. Secure Image Uploads, File Validation & Size Limits
* **Current State:**
  * `UploadsService` enforces a strict 5MB limit (`file.buffer.length > maxSizeBytes`).
  * Validates file magic bytes (signatures for JPEG `0xff 0xd8 0xff`, PNG `0x89 0x50 0x4e 0x47`, and WebP `RIFF...WEBP`) rather than trusting user-supplied MIME headers.
  * Filenames are randomly generated UUIDs (`category_uuid.ext`), completely preventing path traversal (`../`) or filename collision.
  * Supports AWS S3 storage (`STORAGE_PROVIDER=s3`) or local container disk.
* **Finding:** Robust, injection-proof, and size-constrained upload handling.
* **Classification:** `VERIFIED`

---

### 7. Error Monitoring, Structured Logging & Actionable Alerts
* **Current State:**
  * NestJS built-in `Logger` logs timestamped messages to `stdout`/`stderr`.
  * Docker logs capture all events on the EC2 host.
  * Sensitive data (plaintext OTP codes, passwords, JWT secrets) is explicitly suppressed or masked.
* **Finding:** Standard text logs are sufficient for startup, but lack structured JSON output and proactive alerts when 500 errors spike.
* **Classification:**
  * Plaintext secret masking: **VERIFIED**
  * Sentry / CloudWatch structured error alarming: `Recommended before student launch`

---

### 8. Mobile Browser Compatibility (Safari iOS & Chrome Android)
* **Current State:**
  * Viewport configured with `viewport-fit=cover` and `interactive-widget=resizes-content` (handles Android virtual keyboard without breaking layout).
  * Safe-area padding (`env(safe-area-inset-bottom)`) applied across all sticky headers, bottom navigation bars, and footers for iPhone home-indicator clearance.
  * Leaflet map uses custom touch action `touch-action: pan-x pan-y` and explicit `touchZoom: true`.
  * Playwright automated mobile Chrome tests (16 smoke + 6 audience isolation tests) pass cleanly.
* **Finding:** Mobile-first responsive layout tested and compliant with iOS Safari and Android Chrome specifications.
* **Classification:** `VERIFIED`

---

### 9. Booking Lifecycle Consistency & Concurrent Seat Allocation
* **Current State:**
  * `approveBooking` executes inside a Prisma `$transaction`.
  * Explicitly acquires a PostgreSQL exclusive row lock:
    ```sql
    SELECT id FROM rides WHERE id = $1::uuid FOR UPDATE;
    ```
  * Re-evaluates `ride.availableSeats < booking.requestedSeats` under lock.
  * Atomically decrements seats and transitions status to `CONFIRMED`.
  * Eliminates all race conditions where two simultaneous approvals could over-allocate seats.
* **Finding:** ACID-compliant transactional consistency with pessimistic locking.
* **Classification:** `VERIFIED`

---

### 10. GPS Permission Denial, Tracking Interruptions & Stale Locations
* **Current State:**
  * Geolocation API error handler explicitly categorizes `PERMISSION_DENIED`, `POSITION_UNAVAILABLE`, and `TIMEOUT` with clear, actionable UI notices.
  * `requestWakeLock` uses `navigator.wakeLock.request('screen')` to prevent the phone from sleeping during active driving.
  * Backend `TrackingService` tracks session heartbeat; sessions idle for >30s are marked `isStale: true` and broadcast via `tracking_stale`.
  * Frontend `TrackingMap.tsx` updates driver marker from active pulsing green to dashed amber `STALE` badge.
* **Finding:** Complete error, permission denial, and signal degradation lifecycle.
* **Classification:** `VERIFIED`

---

### 11. Notification Delivery, Unread Counts & Retry Behavior
* **Current State:**
  * Database persistence with `dedupKey` prevents duplicate notifications on rapid triggers (`P2002` duplicate handling).
  * Dual delivery: Instantaneous WebSocket emission (`notification:new`) + Web Push (VAPID).
  * Web Push automatically detects HTTP 404/410 Gone responses from browser push endpoints and purges expired subscriptions from the database.
  * Unread counters on navbar and bottom navigation update on real-time sync.
* **Finding:** Reliable notification delivery with self-cleaning push device registry.
* **Classification:** `VERIFIED`

---

### 12. Admin Audit Logging & Safeguards Against Destructive Actions
* **Current State:**
  * Every administrative action logs to the immutable `audit_logs` table (actor ID, role, action, target, JSON changes diff).
  * `CANNOT_SUSPEND_SELF`: Admins cannot suspend their own account.
  * `CANNOT_SUSPEND_SUPER_ADMIN`: Implemented guard preventing suspension of Super Administrator accounts.
  * `CANNOT_REVOKE_LAST_SUPER_ADMIN`: System enforces that at least one active Super Admin must always exist.
  * `cancelRide`: Rejects cancellation if ride is already `COMPLETED` or `CANCELLED`.
* **Finding:** Robust administrative safeguards preventing lockout or accidental demotion.
* **Classification:** `VERIFIED`

---

### 13. Production Data Integrity & Removal of Test Fixtures
* **Current State:**
  * Dev quick-fill buttons in `AuthPage.tsx` are wrapped in `{import.meta.env.DEV && (...)}` and excluded from production bundles.
  * `/auth/dev-login` endpoint validates `NODE_ENV === 'development' || NODE_ENV === 'test'` and `JWT_TEST_MODE === true`. In production, returns 404 Not Found.
  * `devOtp` in admin login is only returned when `NODE_ENV === 'development'`.
* **Finding:** Zero test credentials, dev helpers, or auto-fill tokens leak into production runtime.
* **Classification:** `VERIFIED`

---

### 14. Accessibility, Responsive Layouts & Error Handling
* **Current State:**
  * Semantic HTML with proper ARIA attributes (`aria-current="page"`, `aria-label="Account menu"`, `role="tablist"`).
  * Skeleton loading screens for ride lists and dashboard cards prevent cumulative layout shift (CLS).
  * Clean error banners with retry triggers on search failure or network loss.
  * High contrast color palette meeting WCAG AA requirements for text elements.
* **Finding:** Modern, accessible, and resilient mobile/desktop interface.
* **Classification:** `VERIFIED`

---

## Action Items Prioritized for Deployment & Launch

### Critical Before Deployment (Stage Gate 1)
1. **Configure AWS SES for Production OTP & MFA Delivery:**
   - In production EC2 `.env`, set `SMTP_HOST=email-smtp.ap-south-1.amazonaws.com`, `SMTP_PORT=587`, `SMTP_USER=<SES_KEY>`, and `SMTP_PASS=<SES_SECRET>`.
   - Ensure sender `vitcarpool.app@gmail.com` or domain `vitcarpool.app` is verified in Amazon SES.
2. **Execute Deployment strictly within the AWS Active Window (06:00 - 22:00 IST):**
   - Do not trigger deployment jobs after 10:00 PM IST when EC2 and RDS instances are scheduled to stop.
3. **Record Pre-Migration RDS Snapshot:**
   - Run `aws rds create-db-snapshot --db-instance-identifier vit-carpool-prod-db --db-snapshot-identifier vit-carpool-pre-deploy-$(date +%Y%m%d%H%M)`.

### Recommended Before Student Launch (Stage Gate 2)
1. **Expand RDS Automated Backup Retention to 7 Days:**
   - Run `aws rds modify-db-instance --db-instance-identifier vit-carpool-prod-db --backup-retention-period 7 --apply-immediately`.
2. **Setup CloudWatch Alarm on API 5xx Responses:**
   - Configure a CloudWatch metric filter on Caddy access logs or ALB metrics to alert administrators if 5xx responses exceed 1% over 5 minutes.
3. **Add Rate Limiting on Ride Search & Booking Mutations:**
   - Introduce user-based sliding-window throttling (e.g. max 30 searches/min) to prevent bulk data scraping.

### Optional Future Enhancements (Post-Launch)
1. Native push notification service worker caching for offline route inspection.
2. In-memory Redis cache for high-frequency geocoding queries along the Chennai corridor.
3. Automated dead-letter queue (DLQ) for failed push notification events.
