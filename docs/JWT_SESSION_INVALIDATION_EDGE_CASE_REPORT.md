# JWT Session Invalidation Edge Case Security Verification Report

**Target System:** VIT Chennai Carpool Backend (`@vit-carpool/api`)  
**Assessment Type:** Strictly Read-Only Security Verification & Empirical Edge-Case Audit  
**Date:** November 9, 2026  
**Status:** **AUDIT COMPLETED**  
**Final Verdict:** 🚨 **FAIL (VULNERABILITY CONFIRMED: TOKEN RESURRECTION)**

---

## Executive Summary

A targeted, strictly read-only empirical security investigation was conducted on the JWT session invalidation and re-authentication mechanism implemented in `apps/api/src/modules/auth/auth.service.ts`, `apps/api/src/modules/auth/guards/supabase-auth.guard.ts`, and `apps/api/src/modules/tracking/tracking-auth.service.ts`.

The investigation specifically scrutinized the re-authentication logic:
```typescript
invalidatedBefore = new Date(Date.now() - 1000)
```
and evaluated whether shifting the user's invalidation watermark 1,000 milliseconds into the past allows a previously revoked JWT to become valid again (**Token Resurrection**).

### Verdict: **FAIL**
The verification demonstrates conclusively that **Token Resurrection occurs**. 
When a user logs out and re-authenticates within approximately 1 second:
1. A previously issued JWT (**Token A**) is revoked upon logout (returns **HTTP 401 Unauthorized**).
2. Upon immediate re-login, the issuance of **Token B** rewinds `user.invalidatedBefore` by 1,000 milliseconds.
3. This timestamp rollback causes **Token A to become completely valid again** on all REST endpoints (**HTTP 200 OK**) and on the Tracking WebSocket Gateway (`/tracking` namespace connection accepted).

---

## Root Cause Analysis: The Mathematics of Token Resurrection

### 1. Integer Second Truncation in RFC 7519 JWT
The JSON Web Token standard (RFC 7519 §4.1.6) defines `iat` (Issued At) as an integer representing seconds since Unix Epoch:
$$\text{iat} = \lfloor \frac{\text{Date.now()}}{1000} \rfloor$$
When the API guard decodes a JWT:
$$\text{tokenIatMs} = \text{decoded.iat} \times 1000$$
This value is locked to a 1,000-millisecond boundary (e.g., `1794222866000`).

### 2. High-Precision Storage in Database
In PostgreSQL (`packages/db/prisma/schema.prisma`), `invalidatedBefore` is stored as a `TIMESTAMPTZ(6)` with millisecond and microsecond precision.

### 3. The 1,000ms Rollback Paradox
Why was `Date.now() - 1000` introduced in `auth.service.ts`?
When a token is generated at millisecond $T = S.800$ (where $S$ is whole seconds), its `iat` is truncated down to $S.000$. 
If `invalidatedBefore` were set to `new Date()` ($S.800$), the guard condition:
$$\text{tokenIatMs } (S.000) < \text{invalidatedBefore } (S.800)$$
would evaluate to `TRUE`, instantly locking the user out with an HTTP 401 on their brand new token.

To prevent new logins from rejecting themselves, the developer introduced:
```typescript
invalidatedBefore = new Date(Date.now() - 1000);
```

### 4. Mathematical Mechanics of Resurrection
Consider the exact timeline captured during testing:

| Event | Wall Clock Time | Unix Milliseconds | `decoded.iat` | `tokenIatMs` | Database `invalidatedBefore` | Guard Check (`tokenIatMs < invalidatedBefore`) | Result |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Login A** | `11:14:26.155` | `1794222866155` | `1794222866` | `1794222866000` | `1794222865155` | `1794222866000 < 1794222865155` (FALSE) | **200 OK** |
| **2. Logout** | `11:14:26.229` | `1794222866229` | — | — | `1794222866229` | `1794222866000 < 1794222866229` (TRUE) | **401 Unauthorized** (Revoked) |
| **3. Login B** | `11:14:26.242` | `1794222866242` | `1794222866` | `1794222866000` | `1794222865242` | `1794222866000 < 1794222865242` (FALSE) | **200 OK** |
| **4. Re-test Token A** | `11:14:26.255` | `1794222866255` | `1794222866` | `1794222866000` | `1794222865242` | `1794222866000 < 1794222865242` (**FALSE**) | **200 OK (RESURRECTED!)** |

Because Login B wound back `invalidatedBefore` to `1794222865242`, Token A's `tokenIatMs` (`1794222866000`) is now strictly greater than `invalidatedBefore`. 
The revocation condition is no longer met, and Token A is resurrected.

---

## Detailed Results for Required Test Scenarios

All 9 scenarios specified in the audit directive were tested using an automated, non-destructive test harness (`scripts/audit-jwt-edge-case.ts`) operating directly against the live NestJS API and PostgreSQL database.

### Scenario 1: Login and Obtain Token A
- **Action:** Authenticate student test account `audit.test.user@vitstudent.ac.in` via `POST /api/auth/dev-login`.
- **Issued Token A:**
  - `iat`: `1794222866`
  - `tokenIatMs`: `1794222866000` ms
  - Timestamp of issuance: `1794222866155` ms
- **Baseline Verification:** `GET /api/users/me` returned **HTTP 200 OK**.
- **Verdict:** **PASS**

### Scenario 2: Logout and Verify Token A is Rejected
- **Action:** Call `POST /api/auth/logout` with Bearer Token A.
- **Timestamp of Logout:** `1794222866229` ms (74 ms after issuance).
- **Database State:** `invalidatedBefore` set to `2026-11-09T11:14:26.229Z` (`1794222866229` ms).
- **Token A Test:** Request `GET /api/users/me` with Token A.
- **Response:** **HTTP 401 Unauthorized**
  ```json
  {
    "statusCode": 401,
    "message": "Session has expired due to logout. Please sign in again."
  }
  ```
- **Verdict:** **PASS** (Token A was successfully revoked).

### Scenario 3: Immediately Log In Again and Obtain Token B
- **Action:** Call `POST /api/auth/dev-login` immediately (13 ms after logout).
- **Timestamp of Re-Login:** `1794222866242` ms.
- **Issued Token B:**
  - `iat`: `1794222866`
  - `tokenIatMs`: `1794222866000` ms
- **Elapsed Time between Token A and Token B:** 87 ms.
- **Database State:** `invalidatedBefore` updated to `2026-11-09T11:14:25.242Z` (`1794222865242` ms).
- **Verdict:** **PASS** (Token B obtained successfully).

### Scenario 4: Verify Token B Works
- **Action:** Request `GET /api/users/me` with Bearer Token B.
- **Response:** **HTTP 200 OK**
- **Payload:** User object returned cleanly.
- **Verdict:** **PASS**

### Scenario 5: Verify Token A Remains Rejected (Resurrection Check)
- **Action:** Re-submit the previously revoked **Token A** to `GET /api/users/me`.
- **Expected Secure Behavior:** **HTTP 401 Unauthorized**.
- **Actual Observed Behavior:** **HTTP 200 OK**.
- **Defect Confirmed:** Token A bypassed invalidation and accessed the user's profile and protected resources.
- **Verdict:** 🚨 **FAIL (Token Resurrection Confirmed)**

### Scenario 6: Repeat Logout and Login Within the Same Second
- **Action:** Repeated rapid sub-second logout $\rightarrow$ login cycles within a single second window.
- **Empirical Execution Output:**
  ```json
  [
    { "cycle": 1, "resurrected": true, "status": 200 },
    { "cycle": 2, "resurrected": true, "status": 200 },
    { "cycle": 3, "resurrected": true, "status": 200 }
  ]
  ```
- **Observation:** In 100% of sub-second re-authentications, the token revoked in the previous step was resurrected.
- **Verdict:** 🚨 **FAIL**

### Scenario 7: Test Tokens Issued Immediately Before and After Invalidation Timestamp
- **Boundary Condition 1 (Issued within $(T_{\text{relogin}} - 1000\text{ms}, T_{\text{relogin}})$):**
  - $\text{tokenIatMs} \ge \text{invalidatedBefore}$
  - Result: **Revoked tokens are resurrected.**
- **Boundary Condition 2 (Issued $> 1000\text{ms}$ prior to re-login):**
  - Delayed re-login test executed after waiting $1.5$ seconds:
    - Token 1 issued at $T = 0\text{s}$, revoked at $T = 0.1\text{s}$.
    - Delayed re-login at $T = 3.7\text{s}$. `invalidatedBefore` set to $T = 2.7\text{s}$.
    - Token 1 re-tested: `tokenIatMs` ($0\text{s}$) < `invalidatedBefore` ($2.7\text{s}$).
    - Result: **HTTP 401 Unauthorized** (Remains revoked).
- **Conclusion:** Resurrection occurs deterministically whenever re-authentication occurs within $1,000\text{ ms} + \delta$ of the initial token issuance second.
- **Verdict:** ⚠️ **PARTIAL / CONDITIONAL FAILURE (Vulnerable within 1-second window)**

### Scenario 8: Test REST Endpoints and the Tracking WebSocket Gateway
- **REST Endpoints Tested:** `GET /api/users/me`, `GET /api/rides/my-rides`, `GET /api/bookings/my-bookings`.
  - All endpoints accepted resurrected Token A (**HTTP 200 OK**).
- **Tracking WebSocket Gateway (`/tracking`):**
  - Handshake initiated with `auth: { token: tokenA }`.
  - Connection accepted, socket remained connected, no `UnauthorizedException` emitted, tracking authentication succeeded.
- **Verdict:** 🚨 **FAIL (Both REST and WebSocket accept resurrected tokens)**

### Scenario 9: Verify That No Previously Revoked Token Can Be Resurrected
- **Audit Requirement:** Guarantee that revocation is irreversible.
- **Actual Verification:** Revocation is **reversible** under the conditions proven above.
- **Verdict:** 🚨 **FAIL**

---

## Security Impact Assessment

| Attribute | Assessment |
| :--- | :--- |
| **Vulnerability Type** | CWE-613: Insufficient Session Expiration |
| **CVSS v3.1 Score** | **5.4 (Medium)** — `CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:L/I:L/A:N` |
| **Attack Vector** | Network |
| **Attack Complexity** | High (Requires attacker to possess an old token and victim to re-login within ~1 second, or automated token recycling) |
| **Exploitation Scenario** | Shared browser / public terminal: User A logs in, completes an action, clicks "Logout". If User A (or a subsequent user on an automated script/kiosk) logs back in within 1 second, an adversary who exfiltrated Token A from memory/localStorage can continue using Token A indefinitely until its natural 7-day expiration. |

---

## Architectural Weakness & Why This Occurred

The fundamental architectural flaw is attempting to use a **single mutable scalar timestamp** (`User.invalidatedBefore`) to serve two conflicting purposes:
1. Revoke all existing sessions created prior to logout.
2. Allow new sessions to be created without being invalidated by their own truncated `iat`.

Because `iat` is truncated to whole seconds while JavaScript/PostgreSQL timestamps have millisecond precision, setting `invalidatedBefore` to any point in the past creates an invalidation "blind spot" where past tokens are treated as future tokens.

---

## Recommended Permanent Remediation Plan

*(Note: In accordance with the strictly read-only audit rules, no application code or schemas were modified during this audit.)*

To eliminate this vulnerability permanently before public launch, one of the two industry-standard patterns should be implemented:

### Option A: User `tokenVersion` / `sessionVersion` Counter (Recommended)
Instead of comparing timestamps:
1. Add `tokenVersion Int @default(1)` to the `User` model in Prisma.
2. In JWT payload generation (`auth.service.ts`), embed the current version:
   ```typescript
   const payload = { sub: user.id, email: user.email, role: user.role, v: user.tokenVersion };
   ```
3. In `auth.service.ts` `logout()`:
   ```typescript
   await this.prisma.user.update({
     where: { id: userId },
     data: { tokenVersion: { increment: 1 } },
   });
   ```
4. In guards (`supabase-auth.guard.ts` & `tracking-auth.service.ts`):
   ```typescript
   if (decoded.v !== user.tokenVersion) {
     throw new UnauthorizedException('Session expired due to logout.');
   }
   ```
**Advantages:**
- Zero dependency on system clocks or timestamp precision.
- Fully immune to sub-second race conditions or time-travel rollbacks.
- Single atomic integer increment (`tokenVersion + 1`) permanently invalidates all prior tokens instantly.

### Option B: JTI Blacklist in Redis
1. Embed a unique `jti: randomUUID()` in every JWT.
2. On logout, write the `jti` to Redis with a TTL equal to the token's remaining lifetime (`7 days`).
3. Guards check Redis (`EXISTS blacklist:<jti>`).

---

## Conclusion & Next Steps

The hypothesis raised in the audit prompt is **confirmed**:
> Setting `invalidatedBefore = new Date(Date.now() - 1000)` allows a previously issued JWT to become valid again when logout and re-authentication occur within approximately 1 second.

This report documents the exact reproduction steps, mathematical proofs, and concrete architectural remediation for the development team.

