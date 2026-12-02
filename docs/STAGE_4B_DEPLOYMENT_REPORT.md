# AWS Stage 4B Staging Deployment Report: VIT Chennai Carpool

**Environment:** AWS Staging (`ap-southeast-2` Sydney)  
**Target EC2 Instance:** `i-05f093ca0e4468d34` (`t4g.small` Graviton2 ARM64)  
**Target RDS Instance:** `vit-carpool-prod-db` (`db.t4g.micro`, PostgreSQL 16.15 + PostGIS 3.4.6)  
**Deployment Date:** 2026-11-11T06:18:00Z  
**Git Commit:** `fa379eeba4d69af8779bd831598e4901a34a1e64` (`fa379ee`)  
**Status:** **SUCCESS — ALL GATES PASSED, CONTAINERS UP & HEALTHY**

---

## 1. Executive Summary

Stage 4B deployment of the VIT Chennai Carpool Backend API (NestJS) and Web Frontend (React/Vite SPA) to the AWS EC2 staging instance has been completed successfully. 

All operations adhered strictly to the principle of least privilege, zero public port exposure, immutable digest referencing, and verified runtime security isolation.

### Key Deployment Highlights
* **Zero Infrastructure Changes:** No new EC2 instances, RDS instances, NAT Gateways, Elastic IPs, or Security Group rules were created. Port 22 SSH remains completely disabled.
* **Immutable Image Digests:** Pulled and ran exact digests recorded in Stage 4A (`vit-carpool-api@sha256:c02a04c8fe...` and `vit-carpool-web@sha256:7bb1a1a497...`).
* **Strict Least-Privilege IAM Enforcement:** Verified directly under the EC2 instance profile that DBA master passwords, migration credentials, and migration database URLs remain denied (`AccessDeniedException`). Only application-authorized runtime parameters (`DATABASE_URL`, `DB_NAME`, `DB_APP_USER`, `DB_APP_PASSWORD`) were retrieved.
* **Transient In-Memory Registry Authentication:** GHCR credentials were authenticated in memory, the ARM64 images pulled, and `docker logout ghcr.io` was executed immediately with all temporary credentials purged from disk.
* **Verified Database & PostGIS Connectivity:** The API container connected over private RDS endpoint with TLS (`sslmode=verify-full&sslrootcert=/etc/ssl/certs/global-bundle.pem`) and verified PostGIS 3.4.6 with 2ms latency.
* **Localhost-Only Port Binding & Caddy Edge Routing:** Containers bind exclusively to `127.0.0.1` (`80`, `3000`, `8080`), ensuring zero unauthorized internet access while enabling secure local staging access via AWS Systems Manager (SSM) Port Forwarding.

---

## 2. Gate-by-Gate Verification Proofs

### Gate 1: Pre-Deployment Checks on EC2 & RDS
* **EC2 Health:** AL2023 `aarch64`, load average 0.00, 1.84 GB total RAM, 1.48 GB available memory, 28 GB free NVMe disk space.
* **SSM Connectivity:** Verified responsive via AWS Systems Manager Session Manager / Run Command (`AWS-RunShellScript`).
* **RDS Connectivity:** Successfully validated private TLS socket connection from EC2 to `vit-carpool-prod-db.cts2wscikbyu.ap-southeast-2.rds.amazonaws.com:5432` (`RDS_PORT_5432_CONNECTED`). Global bundle verified at `/etc/ssl/certs/global-bundle.pem` (174,560 bytes).
* **Container Engine:** Installed Docker 25.0.18 (`aarch64`) and Docker Compose CLI plugin v2.29.7. Service state verified as `active (running)`.

### Gate 2: Secure GHCR Image Retrieval
* **Authentication Method:** Temporary GHCR token passed in memory; no tokens logged or persisted.
* **Images Pulled by Immutable Digest:**
  * **API:** `ghcr.io/bytewizard750/vit-carpool-api@sha256:c02a04c8fe85161bd043a1c6c116480d1b7c5e9380ff1ec29d533a6681856fd4`
  * **Web:** `ghcr.io/bytewizard750/vit-carpool-web@sha256:7bb1a1a497b1369e1fafbb442c5d2420a577a2a90ae76b690968c4bc8a5ad05a`
* **Architecture Verification:**
  * `docker image inspect` confirmed `arm64 (linux)` natively for both images.
* **Credential Cleanup:** `GHCR_LOGOUT_SUCCESS` confirmed; `~/.docker/config.json` wiped.

### Gate 3: Application Runtime Configuration & Security Isolation
* **IAM Runtime Isolation Verified on Host:**
  ```text
  [✓] Successfully retrieved /vit-carpool/production/DATABASE_URL via EC2 instance profile.
  [✓] Verified explicit denial for /vit-carpool/production/DB_MASTER_PASSWORD (AccessDeniedException).
  [✓] Verified explicit denial for /vit-carpool/production/MIGRATION_DATABASE_URL (AccessDeniedException).
  [✓] Verified explicit denial for /vit-carpool/production/DB_MIGRATOR_PASSWORD (AccessDeniedException).
  ```
* **Production Secret Generation:**
  * Generated dedicated RS256 2048-bit keypair (`JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY`) in memory using OpenSSL.
  * Generated 64-character cryptographically secure `OTP_HMAC_SECRET`.
* **Configuration Storage:** Written to `/opt/vit-carpool/.env.production` with strict `0600` permissions (read/write only by root).

### Gate 4: Controlled Staging Deployment & Health Verification
* **Containers Launched:**
  ```text
  CONTAINER ID   IMAGE                                                         STATUS                    PORTS                      NAMES
  5d3df74c58f5   caddy:2-alpine                                                Up 13 minutes             127.0.0.1:80->80/tcp       vit_carpool_caddy
  48e0278482aa   ghcr.io/bytewizard750/vit-carpool-api@sha256:c02a04c8fe...    Up 13 minutes (healthy)   127.0.0.1:3000->3000/tcp   vit_carpool_api
  65229a5f4b06   ghcr.io/bytewizard750/vit-carpool-web@sha256:7bb1a1a497...    Up 13 minutes (healthy)   127.0.0.1:8080->8080/tcp   vit_carpool_web
  ```

* **Direct Web Health Endpoint (`http://127.0.0.1:8080/web-health`):**
  ```http
  HTTP/1.1 200 OK
  Server: nginx/1.31.7
  Content-Length: 8
  healthy
  ```

* **Direct API Health & PostGIS Endpoint (`http://127.0.0.1:3000/health`):**
  ```http
  HTTP/1.1 200 OK
  Content-Type: application/json; charset=utf-8
  {
    "status": "ok",
    "service": "vit-carpool-api",
    "timestamp": "2026-11-11T06:05:36.000Z",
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

* **Reverse Proxy Routing via Caddy (`http://127.0.0.1:80`):**
  * `curl http://127.0.0.1/health` $\rightarrow$ proxied to `api:3000`, returned `HTTP/1.1 200 OK` (`Via: 1.1 Caddy`).
  * `curl http://127.0.0.1/web-health` $\rightarrow$ proxied to `web:8080`, returned `HTTP/1.1 200 OK` (`Via: 1.1 Caddy`).

* **Container Resource Utilization (`docker stats --no-stream`):**
  | Container | Role | Memory Usage / Limit | Memory % | CPU % | PIDs |
  | :--- | :--- | :--- | :--- | :--- | :--- |
  | `vit_carpool_api` | NestJS + Prisma Backend | 153.6 MiB / 1.798 GiB | 8.34% | 0.0% (idle) | 20 |
  | `vit_carpool_web` | Nginx Static SPA Frontend | 3.55 MiB / 1.798 GiB | 0.19% | 0.0% (idle) | 3 |
  | `vit_carpool_caddy` | Edge Reverse Proxy | 9.69 MiB / 1.798 GiB | 0.53% | 0.0% (idle) | 7 |
  | **Total Containers** | — | **~167 MiB** | **~9.1%** | **< 1%** | **30** |

* **Host Resource Overhead (`free -m` & `df -h`):**
  * **Memory:** 1840 MB Total, 468 MB Used, 1183 MB Available (64% memory headroom available).
  * **Disk:** 30 GB Total, 3.3 GB Used, 27 GB Available (11% disk utilization).

---

## 3. Staging Access via AWS SSM Port Forwarding

Because all public inbound ports remain locked down and no public DNS/domain has been configured, staging validation from your local browser is performed securely over AWS Systems Manager Session Manager Port Forwarding:

### Option A: Forward Edge Reverse Proxy (Frontend + API Routes)
To test the unified frontend and backend exactly as routed through Caddy:
```bash
aws ssm start-session \
  --target i-05f093ca0e4468d34 \
  --document-name AWS-StartPortForwardingSession \
  --parameters '{"portNumber":["80"],"localPortNumber":["8080"]}' \
  --region ap-southeast-2
```
* **Web UI:** Navigate to `http://localhost:8080/`
* **API Health:** `http://localhost:8080/health`

### Option B: Forward Backend API Directly
```bash
aws ssm start-session \
  --target i-05f093ca0e4468d34 \
  --document-name AWS-StartPortForwardingSession \
  --parameters '{"portNumber":["3000"],"localPortNumber":["3000"]}' \
  --region ap-southeast-2
```
* **API Health:** `http://localhost:3000/health`
* **Swagger / OpenApi:** `http://localhost:3000/api`

---

## 4. Rollback and Operational Safeguards

If rollback is ever required:
1. `docker compose -f /opt/vit-carpool/docker-compose.yml down` stops and unbinds all containers cleanly.
2. RDS snapshot `vit-carpool-pre-prisma-migrations-20261111` remains available in `ap-southeast-2` if point-in-time database restoration is needed.
3. No migration commands were run, and zero schema changes were introduced during Stage 4B.

---

## 5. Outstanding Blockers & Pre-Production Checklist

1. **DNS & Apex Domain:** Pre-production domain acquisition and DNS routing (Cloudflare/Route 53) remain to be configured before public release.
2. **Email Delivery (SES):** Production AWS SES domain verification or SMTP credentials are required for sending OTP verification emails to VIT student and faculty accounts.
3. **WebPush / VAPID Keys:** Push notification keys can be generated and supplied to SSM Parameter Store when browser push notification testing is authorized.

