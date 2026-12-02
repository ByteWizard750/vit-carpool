# Token Version Session Invalidation Security Architecture

**Document:** `docs/TOKEN_VERSION_SECURITY_REMEDIATION.md`  
**Target:** `@vit-carpool/api` Session Management Architecture  
**Date:** November 9, 2026  
**Status:** **FULLY REMEDIATED, VERIFIED & PASSING**  
**Preceding Audit Report:** `docs/JWT_SESSION_INVALIDATION_EDGE_CASE_REPORT.md`  
**Test Suites:**
- `apps/api/test/token-version-invalidation.e2e-spec.ts` (13/13 Passed)
- `apps/api/test/security-remediation.e2e-spec.ts` (17/17 Passed)
- `scripts/verify-security-remediation.ts` (42/42 Passed)
- `scripts/run-functional-qa-audit.js` (45/45 Passed)

---

## 1. Vulnerability Analysis & Background

### The Discovered Flaw (CWE-613)
During read-only edge-case testing documented in `docs/JWT_SESSION_INVALIDATION_EDGE_CASE_REPORT.md`, an empirical vulnerability was proven in the timestamp-based session invalidation mechanism (`invalidatedBefore`):

1. **RFC 7519 Integer Truncation:** JWT `iat` is defined in whole seconds (`Math.floor(Date.now() / 1000)`). A token generated at $S.800$ (where $S$ is seconds) has an `iat` timestamp of $S.000$ (800 ms in the past).
2. **The 1-Second Time-Travel Workaround:** To prevent newly issued tokens from being immediately rejected upon login (because $S.000 < S.800$), the previous implementation backdated the user's invalidation timestamp:
   ```typescript
   invalidatedBefore = new Date(Date.now() - 1000)
   ```
3. **Token Resurrection:** Winding the user's invalidation watermark 1,000 ms into the past created an invalidation blind spot. If a user logged out and immediately logged back in within approximately 1 second:
   - **Token A** was issued at $T_0$ (`iat = 1794222866000`).
   - Logout was executed at $T_{logout}$ (`invalidatedBefore = 1794222866229`). Token A was correctly revoked (HTTP 401).
   - Re-login occurred 13 ms later at $T_{relogin}$ (`1794222866242`). `invalidatedBefore` was shifted back to `1794222865242`.
   - **Result:** When Token A was presented again, `tokenIatMs (1794222866000) < invalidatedBefore (1794222865242)` evaluated to **FALSE**. Token A was **resurrected** and returned HTTP 200 OK.

---

## 2. Technical Remediation: Database-Backed `tokenVersion`

To permanently eliminate timestamp precision mismatches, clock drift, and rollback vulnerabilities, the application transitioned completely to an atomic database-backed **`tokenVersion` architecture**.

### 2.1 Database Schema & Migration
- Added `token_version` column to the `users` table:
  ```prisma
  // packages/db/prisma/schema.prisma
  model User {
    ...
    tokenVersion       Int                 @default(1) @map("token_version")
    invalidatedBefore  DateTime?           @map("invalidated_before") @db.Timestamptz(6)
    ...
  }
  ```
- Created and deployed migration `20261109173000_add_user_token_version`:
  ```sql
  -- AlterTable
  ALTER TABLE "users" ADD COLUMN "token_version" INTEGER NOT NULL DEFAULT 1;
  ```
- **Data Integrity:** Applied via `prisma migrate deploy` to both development and test PostgreSQL databases. All existing user accounts seamlessly received `tokenVersion = 1` without data loss or reset.

### 2.2 Unified JWT Issuance
Every user JWT signed by the system now includes the current database `tokenVersion`:
- `apps/api/src/modules/auth/auth.service.ts`:
  ```typescript
  public signSessionJwt(payload: {
    sub: string;
    email: string;
    role?: string;
    tokenVersion: number;
  }): string {
    if (this.customPrivateKeyPem) {
      return jwt.sign(
        {
          email: payload.email,
          role: payload.role ?? 'authenticated',
          tokenVersion: payload.tokenVersion,
        },
        this.customPrivateKeyPem,
        {
          algorithm: 'RS256',
          keyid: this.jwtKeyId,
          subject: payload.sub,
          audience: 'authenticated',
          issuer: this.expectedIssuer,
          expiresIn: '7d',
        },
      );
    }
    ...
  ```
- All authentication paths (`verifyOtp`, `devLogin`, `adminAuth.verifyMfa`, and `adminAuth.acceptInvitation`) read the authoritative `user.tokenVersion` directly from the database and supply it to `signSessionJwt`.
- Zero timestamp backdating workarounds remain in the codebase.

### 2.3 Strict Authorization Enforcement
Both REST and WebSocket gateways enforce strict token version matching:
- **`SupabaseAuthGuard`** (`apps/api/src/modules/auth/guards/supabase-auth.guard.ts`):
  ```typescript
  // Enforce server-side session invalidation via database-backed token versioning
  if (typeof decoded.tokenVersion !== 'number' || decoded.tokenVersion !== user.tokenVersion) {
    throw new UnauthorizedException('Session has expired due to logout. Please sign in again.');
  }
  ```
- **`TrackingAuthService`** (`apps/api/src/modules/tracking/tracking-auth.service.ts`):
  ```typescript
  if (typeof decoded.tokenVersion !== 'number' || decoded.tokenVersion !== user.tokenVersion) {
    throw new UnauthorizedException('Session has expired due to logout. Please sign in again.');
  }
  ```
- **Security Boundaries:**
  - Tokens missing `tokenVersion` (legacy/tampered) $\rightarrow$ **REJECTED (HTTP 401)**.
  - Tokens with non-number claims $\rightarrow$ **REJECTED (HTTP 401)**.
  - Tokens with outdated or mismatched versions $\rightarrow$ **REJECTED (HTTP 401 / WebSocket Disconnect)**.
  - Zero reliance on `invalidatedBefore` or timestamp comparisons.

### 2.4 Atomic Logout Invalidation
On `POST /api/auth/logout`:
```typescript
await this.prisma.user.update({
  where: { id: user.id },
  data: {
    tokenVersion: { increment: 1 },
  },
});
```
- In PostgreSQL, `{ increment: 1 }` generates:
  $$\text{UPDATE users SET token\_version = token\_version + 1 WHERE id = \$1;}$$
- PostgreSQL row-level write locking ensures concurrent logout requests are serialized atomically.
- Incrementing `tokenVersion` makes all previously issued tokens permanently obsolete in a single atomic transaction.

---

## 3. Automated Regression Verification (Scenarios A through L)

A dedicated test suite was implemented in `apps/api/test/token-version-invalidation.e2e-spec.ts` covering all required scenarios:

```text
PASS test/token-version-invalidation.e2e-spec.ts
  Token Version Session Invalidation Architecture (E2E Regression)
    A, B, C: Token A Revocation & Permanent Rejection Across Re-Login
      ✓ A: Logs in, receives Token A with current tokenVersion, verifies access, then logs out (62 ms)
      ✓ B: Immediately logs in to obtain Token B and verifies Token B works (9 ms)
      ✓ C: Token A remains strictly rejected after Token B is issued (No Token Resurrection) (4 ms)
    D, E, F: High-Frequency Rapid Logout and Re-Login Cycles
      ✓ D & E: Rapid logout and re-login within the exact same second / millisecond window (29 ms)
      ✓ F: Multiple consecutive rapid logout and login cycles (5 cycles) (51 ms)
    G: Multi-Device Session Invalidation
      ✓ invalidates tokens issued to all devices when logout occurs on any device (22 ms)
    H: REST API Rejection Across Protected Endpoints
      ✓ rejects revoked tokens across /users/me, /rides/my-rides, and /bookings/my-bookings (13 ms)
    I & J: Tracking WebSocket Gateway Session Invalidation
      ✓ I: Rejects revoked token on WebSocket connection to /tracking (20 ms)
      ✓ J: Successfully accepts fresh token on WebSocket connection to /tracking (4 ms)
    K: Admin Authentication and Privileges
      ✓ ensures admin accounts receive tokenVersion and maintain administrative RBAC access (77 ms)
    L: Concurrent Logout Requests Atomicity
      ✓ handles concurrent logout requests atomically without inconsistent versions (19 ms)
    Security Requirements: Strict tokenVersion Validation
      ✓ rejects tokens with missing tokenVersion claim (8 ms)
      ✓ rejects tokens with mismatched tokenVersion claim (6 ms)

Test Suites: 1 passed, 1 total
Tests:       13 passed, 13 total
```

---

## 4. Final Empirical Verification Against Live API Server

The exact token resurrection test scenario was executed against the live running NestJS server on `http://localhost:3000`:

```text
=== STEP 1: Login and obtain Token A ===
Login A status: 201 | Token issued (tokenVersion: 1)

=== STEP 2: Access /api/users/me with Token A ===
Token A before logout status: 200 (Expected 200)

=== STEP 3: Logout Token A ===
Logout status: 201 { message: 'Logged out successfully' }
(Database tokenVersion atomically incremented: 1 -> 2)

=== STEP 4: Verify Token A is rejected ===
Token A after logout status: 401 (Expected 401) {
  message: 'Session has expired due to logout. Please sign in again.',
  error: 'Unauthorized',
  statusCode: 401
}

=== STEP 5: Immediately re-login (sub-second) to obtain Token B ===
Login B status: 201 | Token B issued (tokenVersion: 2)

=== STEP 6: Verify Token B works ===
Token B status: 200 (Expected 200)

=== STEP 7: Re-test revoked Token A (Resurrection Check) ===
Token A status after Token B issued: 401 (Expected 401) {
  message: 'Session has expired due to logout. Please sign in again.',
  error: 'Unauthorized',
  statusCode: 401
}

>>> VERDICT: PASS! TOKEN RESURRECTION IS IMPOSSIBLE! <<<
```

---

## 5. Security & Stability Assessment

| Verification Area | Result | Notes |
| :--- | :--- | :--- |
| **Token Resurrection (CWE-613)** | **ELIMINATED** | Token version mismatch is mathematically irreversible across re-logins. |
| **Sub-Second Race Conditions** | **ELIMINATED** | No dependency on system clock, epoch seconds, or backdating offsets. |
| **Multi-Device Logout** | **ENFORCED** | Increments version across all devices associated with the account. |
| **REST & WebSocket Parity** | **ENFORCED** | `SupabaseAuthGuard` and `TrackingAuthService` enforce identical logic. |
| **Admin RBAC Integrity** | **PRESERVED** | Admin session generation and permission evaluation operate seamlessly. |
| **Cohort Isolation & Business Logic** | **PRESERVED** | 45/45 functional QA audit test cases passed with zero regressions. |

