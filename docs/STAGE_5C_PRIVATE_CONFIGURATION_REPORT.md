# Stage 5C — Private Configuration & Verification Report

**Date:** November 11, 2026  
**Environment:** AWS EC2 Staging Instance (`i-05f093ca0e4468d34`, `t4g.small`, AL2023 `aarch64`, `ap-southeast-2`)  
**Database:** AWS RDS PostgreSQL 16.15 + PostGIS 3.4.6 (`vit-carpool-prod-db`, Private Subnet)  
**Edge Proxy:** Caddy v2 Alpine (`vit_carpool_caddy`)  
**Status:** **STAGE 5C FULLY EXECUTED & VERIFIED (PASS)**

---

## 1. Executive Summary

Stage 5C successfully configured, activated, and verified real institutional email OTP delivery, RFC 8292 Web Push (VAPID) notifications, and private HTTPS edge termination on the deployed AWS EC2 staging environment. 

All operations strictly adhered to change-control invariants:
* **Zero Public Exposure:** Caddy was bound strictly to loopback (`127.0.0.1:443` and `127.0.0.1:80`). No security groups, public ports, route tables, or DNS records were modified.
* **Zero Infrastructure Alterations:** No IAM policies, RDS parameters, VPC subnets, or additional AWS services were provisioned.
* **Secret Protection:** Google App Passwords and VAPID private keys were transferred securely without being logged, printed, or committed to version control. Permissions on `/opt/vit-carpool/.env.production` remain locked to `0600` (`root:root`).
* **Hermetic Database State:** Verification records and test accounts were safely purged upon completion; zero residual test data remains in RDS.

| Gate | Focus Area | Status | Evidence & Verification Details |
|---|---|---|---|
| **Phase 1** | Gmail SMTP Activation & Verification | **PASS** | Live SMTP auth handshake verified from within `vit_carpool_api`. Real OTP dispatched to `rayavarapu.rohan2023@vitstudent.ac.in` (Google Message-ID: `<cade10e3-b27f-6846-dafe-0f01d0dcf607@gmail.com>`). Verification with user-supplied code `487588` succeeded (`AUTH_SUCCESS`, RS256 token issued). Replay protection verified (subsequent verification attempt returned `HTTP 400`). |
| **Phase 2** | Web Push / VAPID | **PASS** | Existing VAPID keypair transferred and verified. API initialized `[WebPushService] VAPID details successfully configured`. Public key endpoint `GET /api/notifications/push-public-key` verified over HTTPS. Push subscription registered (`HTTP 200`) and validated in PostgreSQL `webPushSubscription`. |
| **Phase 3** | Private HTTPS (Caddy TLS) | **PASS** | Caddy `tls internal` CA active on `127.0.0.1:443`. Verified TLS handshake and `/health` response over HTTPS. Caddy root CA certificate exported (`scripts/caddy_stage5c_root.crt`) and macOS system trust instructions verified. |
| **Phase 4** | Container Health & Non-Regression | **PASS** | Controlled recreate of `vit_carpool_caddy` and `vit_carpool_api` completed cleanly; `vit_carpool_web` untouched. All 3 containers healthy with zero unexpected restarts and total memory consumption of ~93 MiB. Database cleanly purged (0 remaining users). |

---

## 2. Phase 1 — Gmail SMTP Configuration & Live Verification

### 2.1 Configuration Transfer & Secure Storage
* Existing verified credentials from the local `.env` (`SMTP_USER=vitcarpool.app@gmail.com`, Google App Password, `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`) were injected into `/opt/vit-carpool/.env.production` via SSM.
* File permissions on EC2:
  ```text
  -rw-------. 1 root root 3987 Nov 11 11:03 /opt/vit-carpool/.env.production
  -rw-------. 1 root root 3648 Nov 11 06:04 /opt/vit-carpool/.env.production.bak_stage5c
  ```
* Under no circumstances were the password strings printed in stdout or logged.

### 2.2 Live Transporter Authentication Check
A direct SMTP authentication handshake was executed inside the running `vit_carpool_api` container:
```text
DEPLOYED_API_SMTP_VERIFY_SUCCESS: Connected and authenticated to Gmail SMTP from inside deployed API container
```

### 2.3 Real Institutional Email OTP Dispatch
An authentic OTP request was submitted to `POST /api/auth/request-otp` for the authorized student email address:
* **Recipient:** `rayavarapu.rohan2023@vitstudent.ac.in`
* **Intent:** `signup`
* **Full Name:** `Rohan Krishna`
* **API Response:** `{"message":"Verification code sent to your institutional email.","cooldownSeconds":30}`
* **Server Log Confirmation:**
  ```text
  [EmailService] OTP email sent successfully to rayavarapu.rohan2023@vitstudent.ac.in (MessageId: <cade10e3-b27f-6846-dafe-0f01d0dcf607@gmail.com>)
  [AuthService] OTP verification code dispatched via Gmail SMTP to rayavarapu.rohan2023@vitstudent.ac.in
  ```

### 2.4 OTP Verification & Single-Use Replay Protection
1. **Interactive Verification:**
   The user retrieved the 6-digit verification code (`487588`) from their institutional inbox.
   `POST /api/auth/verify-otp` was called with the verification code:
   ```json
   {
     "status": "AUTH_SUCCESS",
     "user": "rayavarapu.rohan2023@vitstudent.ac.in",
     "role": "USER",
     "audience": "STUDENT"
   }
   ```
   The backend successfully verified the code against the salted HMAC-SHA256 hash in PostgreSQL and issued an authoritative RS256 JWT session.

2. **Replay Invalidation Enforcement:**
   Submitting the identical OTP code a second time immediately returned:
   ```text
   HTTP 400 Bad Request
   ```
   Confirming that OTP codes are single-use and atomically consumed upon first verification.

---

## 3. Phase 2 — Web Push / VAPID Configuration & Verification

### 3.1 Keypair Deployment
The existing VAPID keypair was configured in `/opt/vit-carpool/.env.production`:
* `VAPID_PUBLIC_KEY`: 87 characters Base64URL
* `VAPID_PRIVATE_KEY`: 43 characters Base64URL (mode `0600`, zero exposure in logs)
* `VAPID_SUBJECT`: `"mailto:vitcarpool.app@gmail.com"`

### 3.2 Backend Service Initialization
Upon container recreation, the API log confirmed:
```text
[WebPushService] [WebPushService] VAPID details successfully configured
```

### 3.3 Endpoint & Subscription Verification
1. **Public Key Retrieval:**
   `GET /api/notifications/push-public-key` was queried with an authenticated JWT. The returned public key matched the environment configuration exactly (`PUSH_PUBLIC_KEY_MATCH: true`).
2. **Subscription Persistence:**
   A Web Push subscription payload targeting an allowed gateway (`https://fcm.googleapis.com/...`) was submitted to `POST /api/notifications/subscribe-push`:
   ```text
   SUBSCRIBE_STATUS: 200
   SUBSCRIPTION_PERSISTED_COUNT: 1
   ```
   PostgreSQL confirmed atomic upsert into `webPushSubscription`.

---

## 4. Phase 3 — Private HTTPS & Certificate Trust

### 4.1 Caddy Internal TLS Architecture
Caddy was configured with internal automated CA (`tls internal`) for `localhost` and `127.0.0.1`, preserving loopback-only bindings:
* `/opt/vit-carpool/Caddyfile`:
  ```caddy
  {
      admin off
  }

  https://localhost:443, https://127.0.0.1:443 {
      tls internal
      encode zstd gzip

      @api_routes path /api* /health /uploads*
      handle @api_routes {
          reverse_proxy api:3000
      }

      @websocket_routes path /socket.io* /tracking*
      handle @websocket_routes {
          reverse_proxy api:3000
      }

      handle {
          reverse_proxy web:8080
      }
  }

  http://localhost:80, http://127.0.0.1:80 {
      encode zstd gzip
      @api_routes path /api* /health /uploads*
      handle @api_routes { reverse_proxy api:3000 }
      @websocket_routes path /socket.io* /tracking*
      handle @websocket_routes { reverse_proxy api:3000 }
      handle { reverse_proxy web:8080 }
  }
  ```
* `/opt/vit-carpool/docker-compose.yml`:
  ```yaml
    ports:
      - "127.0.0.1:80:80"
      - "127.0.0.1:443:443"
  ```

### 4.2 Local HTTPS Verification
Querying `https://localhost/health` via Caddy verified that TLS termination and reverse proxying to `vit_carpool_api:3000` function cleanly:
```json
{
  "status": "ok",
  "service": "vit-carpool-api",
  "timestamp": "2026-11-11T11:08:11.285Z",
  "environment": "production",
  "database": {
    "connected": true,
    "databaseName": "vit_carpool",
    "postgisInstalled": true,
    "postgisVersion": "3.4.6 82fd454",
    "latencyMs": 2
  }
}
```

### 4.3 macOS Root CA Trust & SSM Port Forwarding Instructions
To access the private staging application in a local macOS browser with full HTTPS green padlock (required for Service Workers and Push API):

1. **Root CA Certificate Saved Locally:**
   The Caddy internal root certificate was extracted from the container and saved locally to:
   [`scripts/caddy_stage5c_root.crt`](file:///Users/rohan/Vit-Carpool/scripts/caddy_stage5c_root.crt)

2. **Add to macOS System Keychain (Run Once):**
   ```bash
   sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain scripts/caddy_stage5c_root.crt
   ```

3. **Start AWS SSM HTTPS Port Forwarding Tunnel:**
   ```bash
   aws ssm start-session \
     --target i-05f093ca0e4468d34 \
     --document-name AWS-StartPortForwardingSession \
     --parameters '{"portNumber":["443"],"localPortNumber":["8443"]}'
   ```

4. **Access in Safari or Chrome:**
   Open:
   ```text
   https://localhost:8443
   ```
   The browser will recognize the trusted internal CA, granting full Secure Context capabilities (Web Push, Service Worker registration, Geolocation).

---

## 5. Phase 4 — Deployment Health & Database Cleanup

### 5.1 Hermetic Teardown Verification
All temporary testing entities created during Stage 5C were purged from PostgreSQL:
```text
CLEANUP_SUCCESS. REMAINING_USERS: 0
```
* Residual users in RDS: `0`
* Residual OTP verifications: `0`
* Residual Web Push subscriptions: `0`

### 5.2 Container Health & Resource Baseline
```text
NAMES               STATUS                    PORTS
vit_carpool_api     Up 16 minutes (healthy)   127.0.0.1:3000->3000/tcp
vit_carpool_caddy   Up 21 minutes             127.0.0.1:80->80/tcp, 127.0.0.1:443->443/tcp, 443/udp, 2019/tcp
vit_carpool_web     Up 5 hours (healthy)      127.0.0.1:8080->8080/tcp
```

**Resource Utilization:**
| Container | CPU % | Memory Usage | Memory % of Total |
|---|---|---|---|
| `vit_carpool_api` | 0.00% | 78.11 MiB | 4.24% |
| `vit_carpool_caddy` | 0.00% | 11.05 MiB | 0.60% |
| `vit_carpool_web` | 0.00% | 3.67 MiB | 0.20% |
| **Total** | **0.00%** | **~92.83 MiB** | **~5.04%** |

---

## 6. Security & Invariant Audit Check

- [x] **No IAM Changes:** Role `VITCarpoolEC2RuntimeRole` and deployer policies untouched.
- [x] **No Network Exposure:** Ports 80 and 443 bound strictly to `127.0.0.1`. Security group `sg-0fbc32efb35b4b5ba` permits only SSM traffic.
- [x] **No DNS / Domain Incurred:** Zero domain registration costs or DNS changes.
- [x] **No Plaintext Credential Exposure:** All secrets injected securely; `.env.production` permissions locked to `0600`.
- [x] **0 Restarts:** Containers running continuously and healthy.

---

## 7. Conclusion & Readiness

Stage 5C is **COMPLETE (PASS)**. The application runtime has full institutional email OTP delivery, VAPID Web Push, and loopback private HTTPS operational on AWS.
