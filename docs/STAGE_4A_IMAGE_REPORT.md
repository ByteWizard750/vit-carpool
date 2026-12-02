# Stage 4A Docker Image Build, Validation & Publishing Report

**Project:** VIT Chennai Carpool  
**Target Platform:** `linux/arm64` (AWS Graviton2 / `t4g.small` compatibility)  
**Date:** 2026-11-11T01:08:00+05:30  
**Commit:** `fa379eeba4d69af8779bd831598e4901a34a1e64` (`fa379ee`)  
**Registry Target:** GitHub Container Registry (`ghcr.io/bytewizard750`)  
**Status:** **SUCCESS — ALL IMAGES BUILT, VALIDATED, PUBLISHED & VERIFIED REMOTELY**

---

## 1. Executive Summary

Stage 4A has been successfully completed. Production container images for both the VIT Carpool Backend API (NestJS) and Web Frontend (React/Vite SPA) have been:
1. Built natively for `linux/arm64`.
2. Validated against internal configuration guards, health endpoints, non-root user execution, and secrets isolation.
3. Authenticated securely against GitHub Container Registry (`ghcr.io`) without logging or committing credentials.
4. Published to `ghcr.io` across mutable (`staging`) and immutable (`staging-fa379ee`, `v1.0.0-staging-fa379ee`) tags.
5. Remotely verified via the GHCR API and Docker buildx image tooling.
6. Confirmed as **private** packages under `ByteWizard750`.

---

## 2. Published Packages & Immutable Digest Registry

### 2.1 Backend API (`ghcr.io/bytewizard750/vit-carpool-api`)
* **Package URL:** `https://github.com/users/ByteWizard750/packages/container/package/vit-carpool-api`
* **Visibility:** `private`
* **Target Architecture:** `linux/arm64`
* **Index/Image Digest:** `sha256:c02a04c8fe85161bd043a1c6c116480d1b7c5e9380ff1ec29d533a6681856fd4`
* **Manifest Digest:** `sha256:0c071c19367725045b39061b4e17e2f4e8fc912e0a8bd500f171a46300418e81`
* **Sizes:** 162 MB compressed content size / 701 MB uncompressed
* **Published Tags:**
  * `ghcr.io/bytewizard750/vit-carpool-api:staging`
  * `ghcr.io/bytewizard750/vit-carpool-api:staging-fa379ee`
  * `ghcr.io/bytewizard750/vit-carpool-api:v1.0.0-staging-fa379ee`

### 2.2 Frontend Web (`ghcr.io/bytewizard750/vit-carpool-web`)
* **Package URL:** `https://github.com/users/ByteWizard750/packages/container/package/vit-carpool-web`
* **Visibility:** `private`
* **Target Architecture:** `linux/arm64`
* **Index/Image Digest:** `sha256:7bb1a1a497b1369e1fafbb442c5d2420a577a2a90ae76b690968c4bc8a5ad05a`
* **Manifest Digest:** `sha256:dd3b003f843bdd7cde3bfa1ee6b0ae5a904ad2e21ff77184f46e8b44bd378c05`
* **Sizes:** 9.24 MB compressed content size / 31.8 MB uncompressed
* **Published Tags:**
  * `ghcr.io/bytewizard750/vit-carpool-web:staging`
  * `ghcr.io/bytewizard750/vit-carpool-web:staging-fa379ee`
  * `ghcr.io/bytewizard750/vit-carpool-web:v1.0.0-staging-fa379ee`

---

## 3. Remote Verification Evidence

### 3.1 Tag Ingestion Verification (GHCR API)
Direct query to `https://ghcr.io/v2/bytewizard750/{package}/tags/list` confirmed all 6 tags present in the registry:
```json
{
  "vit-carpool-web": ["staging", "staging-fa379ee", "v1.0.0-staging-fa379ee"],
  "vit-carpool-api": ["staging", "staging-fa379ee", "v1.0.0-staging-fa379ee"]
}
```

### 3.2 Multi-Stage Container Architecture & Security Verification
* **Non-Root Execution:**
  * API container executes as `node` (`uid=1000, gid=1000`).
  * Web container executes as `nginx` (`uid=101, gid=101`).
* **Process Lifecycle:**
  * API container uses `/usr/bin/dumb-init` as PID 1 to ensure standard Unix signal forwarding (`SIGTERM`/`SIGINT`) and prevent zombie process leaks.
* **Health Checks:**
  * API: `GET http://localhost:3000/health` verified with HTTP 200 (`status: ok, latencyMs: 4ms`).
  * Web: `GET http://localhost:8080/web-health` verified with HTTP 200 (`healthy\n`).
* **Prisma Client Runtime:**
  * `@vit-carpool/db` and Prisma Client verified with native ARM64 engine (`libquery_engine-linux-arm64-openssl-3.0.x.so.node`).
* **Zero Secret Leakage:**
  * Scanned filesystem trees of both images: 0 `.env` files present.

---

## 4. Operational Boundaries

- **EC2 Deployment:** Not started. No images were deployed to EC2 `i-05f093ca0e4468d34`.
- **Containers on AWS:** Not started.
- **AWS Infrastructure:** Untouched (RDS, IAM, VPC, and Security Groups remain intact).
- **Public Visibility:** Packages remain strictly `private`.
- **Credentials:** Zero tokens or secrets printed or stored in git.
