# Pre-Release Git & Working Tree Review

**Date:** November 9, 2026  
**Target Release:** Staging Release v1.0.0-rc.1  
**Repository:** `vit-carpool` (`origin/main`)  
**Status:** **READY FOR STAGING COMMIT (Awaiting Approval)**  

---

## 1. Executive Summary

This pre-release review provides a line-by-line inspection of the working tree prior to committing and tagging the initial staging release for VIT Chennai Carpool.

- **Total Modified Files:** 14 files (100% intentional, covering SEC-01 through SEC-06 and the database-backed `tokenVersion` architecture).
- **Total Untracked Files:** 17 files/directories categorized into production code, database migrations, automated test suites, audit documentation, and ephemeral artifacts.
- **Exposure Check:** **PASS** — No secrets, private credentials, `.env` files, or production private keys are staged or tracked.
- **Prisma Migrations:** **PASS** — 22 migrations present and synchronized across both `vit_carpool_dev` and `vit_carpool_test`.
- **Quality Gates:**
  - `pnpm typecheck`: **0 errors** (4 of 4 workspace packages passed).
  - `pnpm test`: **650 / 650 tests passed** (36 of 36 suites passed).
  - `pnpm build`: **0 errors** (`@vit-carpool/contracts`, `@vit-carpool/db`, `@vit-carpool/api`, `@vit-carpool/web`).
- **Commit Status:** **NO COMMIT CREATED.** Awaiting explicit administrative sign-off.

---

## 2. Review of Modified Files (14 Files)

Every modified file was inspected against `origin/main` (`fa379ee`). All changes strictly map to authorized security remediations and architectural hardening:

| File Path | Component | Scope / Intentionality | Unrelated Changes? |
| :--- | :--- | :--- | :--- |
| `.env.example` | Root Config | Added explicit documentation for mandatory `OTP_HMAC_SECRET` (`openssl rand -hex 32`). | None |
| `apps/api/package.json` | API Dependencies | Added `helmet: "^8.0.0"` for HTTP security headers (SEC-05). | None |
| `pnpm-lock.yaml` | Lockfile | Updated for `helmet@8.3.0` and its dependency tree. | None |
| `apps/api/src/main.ts` | API Bootstrap | Registered Helmet middleware (`contentSecurityPolicy`, `dnsPrefetchControl`, `frameguard`, `hsts`, `noSniff`), disabled `x-powered-by`, and restricted Swagger API documentation to non-production environments (`NODE_ENV !== 'production'`) (SEC-05). | None |
| `apps/api/src/modules/admin/admin-auth.service.ts` | Admin Auth | Enforced fail-closed behavior when `OTP_HMAC_SECRET` is missing; corrected MFA code generation upper bound to `crypto.randomInt(100000, 1000000)`; removed plaintext MFA code logging (SEC-01); embedded `tokenVersion: user.tokenVersion` in admin JWT payload. | None |
| `apps/api/src/modules/auth/auth.service.ts` | Core Auth | Enforced fail-closed validation on `OTP_HMAC_SECRET`; updated `signSessionJwt` to embed `tokenVersion`; updated `verifyOtp` to issue JWTs with current database `tokenVersion`; implemented atomic `logout` invalidation via `tokenVersion: { increment: 1 }` in PostgreSQL. | None |
| `apps/api/src/modules/auth/auth.controller.ts` | Auth Controller | Updated `devLogin` to invoke `authService.signSessionJwt`, ensuring development sessions embed `tokenVersion`; removed legacy timestamp backdating logic. | None |
| `apps/api/src/modules/auth/guards/supabase-auth.guard.ts` | Auth Guard | Enforced strict `tokenVersion` equality verification (`typeof decoded.tokenVersion !== 'number' || decoded.tokenVersion !== user.tokenVersion` $\rightarrow$ HTTP 401). Superseded fragile timestamp comparisons. | None |
| `apps/api/src/modules/auth/jwt-keys.fixture.ts` | Auth Fixture | Added `tokenVersion?: number | null` parameter (defaults to 1, supports explicit missing claim testing for test harness). Retained strict runtime check preventing use in `production`. | None |
| `apps/api/src/modules/bookings/boarding-otp.service.ts` | Booking OTP | Enforced fail-closed behavior when `OTP_HMAC_SECRET` is missing in non-test environments (SEC-02). | None |
| `apps/api/src/modules/notifications/notifications.controller.ts` | Web Push | Enforced SSRF protection on `/api/notifications/push/subscribe` using `validatePushEndpoint(body.endpoint)` (SEC-04). | None |
| `apps/api/src/modules/notifications/web-push.service.ts` | Web Push Service | Validated endpoint URL before outbound HTTP dispatch using `validatePushEndpoint` (defense-in-depth against stored SSRF) (SEC-04). | None |
| `apps/api/src/modules/tracking/tracking-auth.service.ts` | Tracking Gateway | Enforced `tokenVersion` claim verification on WebSocket connection handshakes; rejected tokens with missing or stale versions. | None |
| `packages/db/prisma/schema.prisma` | DB Schema | Added `tokenVersion Int @default(1) @map("token_version")` and `invalidatedBefore DateTime? @map("invalidated_before")` to `User` model. | None |

**Confirmation:** No unrelated application logic, UI components, corridor search logic, or vehicle booking algorithms were modified.

---

## 3. Untracked Files Review & Categorization

The untracked files in the working tree are categorized below:

### Category A: Files to Commit (16 Items)

These files represent permanent production implementations, database migrations, regression test suites, audit logs, and operational scripts:

1. **Production Code:**
   - `apps/api/src/modules/notifications/push-endpoint.validator.ts`: SSRF validator enforcing HTTPS, domain allowlist (Google FCM, Mozilla, Apple, Microsoft WNS), private IP/localhost blocking, port restrictions, credential stripping, and loopback guards.
2. **Database Migrations:**
   - `packages/db/prisma/migrations/20261109153000_add_user_invalidated_before/migration.sql`: Safe nullable column addition.
   - `packages/db/prisma/migrations/20261109173000_add_user_token_version/migration.sql`: Safe column addition with `DEFAULT 1 NOT NULL`.
3. **Automated E2E Test Suites:**
   - `apps/api/test/security-remediation.e2e-spec.ts`: Complete regression suite covering SEC-01 through SEC-06 (18 tests).
   - `apps/api/test/token-version-invalidation.e2e-spec.ts`: Exhaustive session invalidation and edge-case suite (6 tests).
4. **Audit & Verification Documentation:**
   - `docs/PRE_LAUNCH_SECURITY_AUDIT.md`: Original 6 security findings and threat model.
   - `docs/SECURITY_REMEDIATION_REPORT.md`: Implementation record for SEC-01 through SEC-06.
   - `docs/SECURITY_REMEDIATION_VERIFICATION.md`: Independent verification report for SEC-01 through SEC-06.
   - `docs/JWT_SESSION_INVALIDATION_EDGE_CASE_REPORT.md`: Root-cause analysis of timestamp-based revocation flaws.
   - `docs/TOKEN_VERSION_SECURITY_REMEDIATION.md`: Architecture specification for database-backed token versioning.
   - `docs/TOKEN_VERSION_FINAL_SECURITY_VERIFICATION.md`: Independent verification of `tokenVersion` enforcement.
   - `docs/PRE_LAUNCH_FUNCTIONAL_QA_REPORT.md`: Functional QA verification report (45/45 tests passing).
   - `docs/FINAL_PRE_LAUNCH_READINESS_REPORT.md`: Comprehensive infrastructure and operational readiness audit.
   - `docs/FINAL_RELEASE_AUDIT.md`: Holistic pre-release audit covering code health, builds, and migrations.
5. **Operational Verification Scripts:**
   - `scripts/run-functional-qa-audit.js`: Automated end-to-end QA audit script exercising all 45 platform flows.
   - `scripts/verify-security-remediation.ts`: Script verifying security controls against live instances.

---

## 4. Files That Should NOT Be Committed (1 Item)

| File Path | Description | Action Required |
| :--- | :--- | :--- |
| `docs/pre-launch-qa-results.json` | Ephemeral test execution artifact generated by `scripts/run-functional-qa-audit.js` during local testing. Contains raw HTTP request/response dumps. | **Do NOT commit.** Add `docs/*-results.json` to `.gitignore` or omit from `git add`. |

---

## 5. Security & Credentials Review

An exhaustive scan of all modified and untracked files revealed:

1. **No Hardcoded Secrets:**
   - No production private keys, AWS access keys, Mapbox access tokens, database passwords, or institutional SMTP passwords are present in git diffs or untracked files.
   - `.env` remains properly untracked and excluded via `.gitignore`.
2. **Cryptographic Test Fixtures:**
   - `apps/api/src/modules/auth/jwt-keys.fixture.ts` contains deterministic RSA keys used strictly during local Jest execution.
   - It includes an active production fail-closed safeguard:
     ```ts
     if (process.env.NODE_ENV === 'production') {
       throw new Error('SECURITY VIOLATION: Mock JWT key fixture must never be loaded in production');
     }
     ```
3. **SSRF Push Notification Security:**
   - Outbound push endpoints are validated against strict allowed domains with regex anchor validation (`.push.apple.com`, `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.notify.windows.com`).
   - Private IP ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), IPv6 unique local/link-local, cloud metadata (`169.254.169.254`), and loopback addresses are blocked.
4. **Token Invalidation Security:**
   - Logout increments `tokenVersion` atomically.
   - All subsequent requests with previous token versions fail with HTTP 401 across both REST and WebSocket `/tracking` gateways.
   - Timestamp backdating and race condition resurrection vulnerabilities are permanently eliminated.

---

## 6. Database Migrations Status

Checked against PostgreSQL database `vit_carpool_dev` on port 5433:

```text
Prisma schema loaded from prisma/schema.prisma
Datasource "db": PostgreSQL database "vit_carpool_dev", schema "public" at "127.0.0.1:5433"

22 migrations found in prisma/migrations

Database schema is up to date!
```

Both new migrations:
- `20261109153000_add_user_invalidated_before`
- `20261109173000_add_user_token_version`

are clean, idempotent, non-destructive to existing user data, and fully recorded in `_prisma_migrations`.

---

## 7. Verification Test Results

### 7.1. TypeScript Compilation (`pnpm typecheck`)
- Command: `pnpm build:contracts && pnpm -r run typecheck`
- Packages:
  - `@vit-carpool/contracts`: 0 errors
  - `@vit-carpool/db`: 0 errors
  - `@vit-carpool/api`: 0 errors
  - `@vit-carpool/web`: 0 errors
- **Result:** **PASS (0 errors)**

### 7.2. Automated E2E Test Suite (`pnpm test`)
- Command: `pnpm -r run test`
- Summary:
  ```text
  Test Suites: 36 passed, 36 total
  Tests:       650 passed, 650 total
  Snapshots:   0 total
  Time:        56.876 s
  ```
- Key verified test suites:
  - `security-remediation.e2e-spec.ts`: PASSED (SEC-01 to SEC-06)
  - `token-version-invalidation.e2e-spec.ts`: PASSED (Database token versioning)
  - `proximity-notifications.e2e-spec.ts`: PASSED
  - `tracking-gateway-backend.e2e-spec.ts`: PASSED
  - `rides.e2e-spec.ts`: PASSED
  - `cab-share-integrity.e2e-spec.ts`: PASSED
- **Result:** **PASS (100% passing)**

### 7.3. Production Build (`pnpm build`)
- Command: `pnpm build`
- Output:
  - `@vit-carpool/contracts`: Compiled successfully (`tsc`).
  - `@vit-carpool/db`: Prisma client generated (`v5.22.0`) and compiled.
  - `@vit-carpool/api`: NestJS application compiled successfully to `apps/api/dist/`.
  - `@vit-carpool/web`: Vite production bundle generated successfully to `apps/web/dist/` (HTML: 1.57 kB, CSS: 81.34 kB, JS: 1,114.80 kB).
- **Result:** **PASS (All builds succeeded)**

---

## 8. Recommended Staging Commit

### Option A: Single Consolidated Pre-Release Commit (Recommended)

```git
git add .env.example pnpm-lock.yaml packages/db/prisma/schema.prisma packages/db/prisma/migrations/ apps/api/package.json apps/api/src/ apps/api/test/security-remediation.e2e-spec.ts apps/api/test/token-version-invalidation.e2e-spec.ts scripts/ docs/*.md
```

#### Proposed Commit Message:

```text
chore(release): prepare v1.0.0-rc.1 staging release with security hardening

- Harden authentication with database-backed tokenVersion session invalidation
- Resolve security audit findings SEC-01 through SEC-06:
  - SEC-01: Remove plaintext MFA logging and correct 6-digit randomInt range
  - SEC-02: Enforce fail-closed cryptographic secrets (OTP_HMAC_SECRET)
  - SEC-03: Implement AdminGuard JWT revocation validation
  - SEC-04: Add SSRF push endpoint domain/IP validation
  - SEC-05: Register Helmet security headers and isolate Swagger docs
  - SEC-06: Restrict CORS origin and preflight controls
- Add Prisma migrations for invalidatedBefore and tokenVersion columns
- Add comprehensive E2E test suites for security remediation and session revocation
- Include functional QA audit reports, readiness assessments, and verification scripts
```

---

## 9. Current Status & Approval Request

> [!IMPORTANT]
> In accordance with instructions, **no commit has been created**, **no files have been reverted or modified**, and **no remote operations have been executed**.
> 
> The repository is in a clean, fully verified state ready for staging release staging.
> 
> Please review this document and indicate whether you approve creating the staging release commit using the recommended commit message.

