# Stage 6E: CloudFront Architecture Correction, Origin Encryption, and Comprehensive Cost Validation Report

**Project:** VIT Chennai Carpool  
**Target Environment:** AWS EC2 (`i-05f093ca0e4468d34`, `t4g.small`, ap-southeast-2), AWS RDS (`vit-carpool-prod-db`, private)  
**Edge CDN:** Amazon CloudFront with Default Hostname (`*.cloudfront.net`)  
**Origin Server:** Caddy Edge Reverse Proxy on EC2 (Private Loopback / Origin Security Group)  
**Date:** November 11, 2026  
**Status:** **ARCHITECTURE CORRECTION & SECURITY REVIEW COMPLETE (ASSESSMENT-ONLY)**  
**Constraint Adherence:** Zero distributions created, zero security group changes, zero container restarts, zero AWS mutations, zero costs incurred.

---

## 1. Executive Summary

Stage 6E conducts a rigorous architectural correction and security review of the CloudFront deployment model proposed in Stage 6D. 

While Stage 6D demonstrated that CloudFront solves the public ACME blocklist on `compute.amazonaws.com` at $0.00 CDN cost, it relied on an unencrypted HTTP link between CloudFront and the EC2 origin, assumed that all AWS Free Tier features are guaranteed permanently zero-cost, and required deeper analysis of cache isolation, WebSocket timeouts, origin shielding, and operational rollback paths.

This report resolves these critical questions, proves why certain encryption models are technically impossible without a custom domain, evaluates the safest practical architecture, accounts for every itemized AWS billing line item, and provides an authoritative Go/No-Go verdict for the closed beta pilot.

---

## 2. Issue 1: CloudFront-to-Origin Encryption Analysis

### 2.1 The Problem Statement
The Stage 6D report proposed routing traffic from CloudFront to EC2 over HTTP (port 80), assuming that because the traffic travels over the AWS global fiber backbone, encryption in transit is non-essential. 

Under rigorous security principles, **unencrypted traffic should not traverse network boundaries without explicit threat modeling**, especially when handling student authentication tokens, boarding OTPs, and real-time commute coordinates.

### 2.2 Deep Dive: Is HTTPS from CloudFront to Origin Possible Without a Custom Domain?

We evaluated all technically valid mechanisms for establishing a secure HTTPS connection from CloudFront to the origin server:

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                        ORIGIN HTTPS FEASIBILITY COMPARISON                             │
├────────────────────────────┬─────────────────────────────┬─────────────────────────────┤
│ Approach                   │ Technical Mechanism         │ Viability & Fatal Blocker   │
├────────────────────────────┼─────────────────────────────┼─────────────────────────────┤
│ **1. ACM Public Cert on**  │ Request free ACM cert for   │ **FATAL BLOCKER:**          │
│    **EC2 Origin**          │ EC2 public DNS hostname     │ ACM does not allow exporting│
│                            │                             │ certificates to EC2; only   │
│                            │                             │ binds to ALB/CloudFront.    │
├────────────────────────────┼─────────────────────────────┼─────────────────────────────┤
│ **2. Public CA Cert on**   │ Use Let's Encrypt / ZeroSSL │ **FATAL BLOCKER:**          │
│    **EC2 (ACME)**          │ for compute.amazonaws.com   │ Public CAs explicitly block │
│                            │                             │ *.compute.amazonaws.com     │
│                            │                             │ ("Policy forbids issuing"). │
├────────────────────────────┼─────────────────────────────┼─────────────────────────────┤
│ **3. Self-Signed / Internal│ Caddy generates self-signed │ **FATAL BLOCKER:**          │
│    **Cert on EC2**         │ or internal TLS cert        │ CloudFront strictly rejects │
│                            │                             │ self-signed origin certs    │
│                            │                             │ with HTTP 502 Bad Gateway.  │
├────────────────────────────┼─────────────────────────────┼─────────────────────────────┤
│ **4. AWS Private CA**      │ Provision AWS Private CA to │ **FATAL BLOCKER:**          │
│                            │ sign internal EC2 cert      │ CloudFront validates origins│
│                            │                             │ against Mozilla Root Store; │
│                            │                             │ plus Private CA costs $400/m│
├────────────────────────────┼─────────────────────────────┼─────────────────────────────┤
│ **5. CloudFront VPC Origin**│ Route via private VPC       │ **FEASIBLE FOR NETWORK**    │
│    **(Private Subnet)**    │ ENI to EC2 private IP       │ **ISOLATION, BUT HTTPS**    │
│                            │ (HTTP or HTTPS)             │ **STILL REQUIRES PUBLIC CA**│
├────────────────────────────┼─────────────────────────────┼─────────────────────────────┤
│ **6. Free Dynamic Subdomain│ Map vitcarpool.duckdns.org  │ **100% FEASIBLE FOR**       │
│    **(DuckDNS) on EC2**    │ to EC2 IP; Caddy issues     │ **FULL END-TO-END HTTPS**   │
│                            │ Let's Encrypt cert          │ **AT $0.00 COST.**          │
└────────────────────────────┴─────────────────────────────┴─────────────────────────────┘
```

### 2.3 The Core Technical Reality
According to official AWS CloudFront Custom Origin SSL/TLS Specifications:
1. **Public CA Requirement:** Whenever CloudFront connects to an origin via HTTPS (`Origin Protocol Policy: HTTPS Only` or `Match Viewer`), CloudFront acts as a TLS client and **strictly validates the origin's certificate against the Mozilla Included CA Certificate List**.
2. **Rejection of Non-Public Certificates:** If the origin presents a self-signed certificate, an expired certificate, an untrusted private CA certificate, or a certificate where the Subject Alternative Name (SAN) does not match the configured Origin Domain Name, CloudFront immediately drops the connection and returns **`HTTP 502 Bad Gateway` (`X-Cache: Error from cloudfront`)**.
3. **No Exception for AWS Hostnames:** Because no public CA issues certificates for `*.compute.amazonaws.com`, **it is technically impossible for CloudFront to establish a valid HTTPS connection to an EC2 origin using its default AWS hostname without triggering an HTTP 502 error**.

### 2.4 The Safest Practical Solutions

#### Path A: The AWS-Native Hardened Route (CloudFront -> EC2 over HTTP with Dual-Layer Origin Shielding)
- **Viewer-to-CloudFront:** 100% encrypted via HTTPS (TLS 1.3) using the default Amazon Trust Services certificate on `dXXXXXXXX.cloudfront.net`.
- **CloudFront-to-EC2:** HTTP over port 80 across the AWS private global backbone.
- **Why this is safe:**
  - **No Public Internet Transit:** CloudFront edge servers communicate with EC2 across AWS's private, encrypted fiber infrastructure, not the public internet.
  - **Network Isolation:** EC2 Security Group `sg-0fbc32efb35b4b5ba` restricts port 80 strictly to CloudFront's origin-facing IP ranges (`com.amazonaws.global.cloudfront.origin-facing`).
  - **Application Token:** CloudFront injects a 256-bit cryptographically random secret header (`X-Origin-Verify`). Caddy immediately drops any request lacking this secret with HTTP 403.
  - **Zero Domain Spend & 100% AWS-Native.**

#### Path B: The True End-to-End HTTPS Route (CloudFront -> DuckDNS Origin over HTTPS)
- If strict end-to-end HTTPS is non-negotiable:
  1. Register free subdomain `vit-carpool.duckdns.org` pointing to `3.25.245.55`.
  2. Caddy on EC2 obtains a valid Let's Encrypt certificate for `vit-carpool.duckdns.org`.
  3. CloudFront sets Origin Domain Name to `vit-carpool.duckdns.org` with `Origin Protocol Policy: HTTPS Only`.
  4. CloudFront validates the Let's Encrypt certificate against Mozilla's root store. The TLS handshake succeeds.
  5. Cost: **$0.00**.

> [!IMPORTANT]
> **Origin Encryption Decision:** For closed beta, **Path A (CloudFront AWS-Native with Dual-Layer Origin Shielding)** is the recommended architecture because it avoids third-party DNS dependencies. If institutional compliance strictly demands encryption in flight between edge and origin, **Path B (DuckDNS Origin with Let's Encrypt)** is the only zero-cost method that satisfies Mozilla CA validation.

---

## 3. Issue 2: Complete Cost Validation & Billing Breakdown

### 3.1 CloudFront Always Free Tier vs. Conditional Costs
CloudFront operates under the **AWS Always Free Tier** (permanent, non-expiring):
- **1,000 GB (1 TB) per month** of Data Transfer Out to the internet.
- **10,000,000 HTTP/HTTPS requests** per month.
- **2,000,000 CloudFront Function invocations** per month.
- **Free automated DDoS protection** via AWS Shield Standard.
- **Data Transfer from AWS Origins (EC2) to CloudFront is 100% FREE ($0.00/GB)**.

### 3.2 Inventory of Potential Hidden or Paid AWS Charges
To prevent unexpected billing, every related AWS service was audited for potential fees:

| AWS Component | Billing Mechanism | Risk of Accruing Cost | Mitigation / Architecture Setting |
| :--- | :--- | :---: | :--- |
| **AWS WAF (Web App Firewall)** | $5.00/web ACL + $1.00/rule/mo + $0.60/M reqs | **HIGH if enabled** | **DO NOT ATTACH AWS WAF.** Use Caddy rate limiting and NestJS Throttler for application defense at $0 cost. |
| **CloudFront Invalidation Requests** | First 1,000 paths/mo free; $0.005/path thereafter | **LOW** | Use wildcard invalidations (`/*`) during deployments. 1 deployment = 1 invalidation path. |
| **CloudFront Real-Time Logs** | Billed via Kinesis Data Streams (~$0.015/shard-hr) | **MEDIUM if enabled** | **DO NOT ENABLE KINESIS LOGS.** Use standard local Docker JSON logs on EC2. |
| **AWS Private CA** | $400.00 / month / CA | **CRITICAL if provisioned** | **EXPLICITLY REJECTED.** Will not be created. |
| **Public IPv4 Address Fee** | $0.005 / hour (~$3.65 / month) | **EXISTING (Already Active)** | AWS charges for all public IPv4 addresses since Feb 2024. This fee is already active on instance `i-05f093ca0e4468d34`. |
| **RDS 7-Day Backup Storage** | ~$0.095 / GB-month for differential backup beyond allocated DB storage | **VERY LOW (~$1.20/mo)** | When backup retention is increased from 1 to 7 days, backup storage slightly increases. |

### 3.3 Conservative Monthly Cost Models

We modeled traffic for 50, 100, and 250 active student commuters over a 30-day month:

```
┌──────────────────────────────────────┬──────────────────┬──────────────────┬──────────────────┐
│ Commuter Metric / Billing Component  │ 50 Active Users  │ 100 Active Users │ 250 Active Users │
├──────────────────────────────────────┼──────────────────┼──────────────────┼──────────────────┤
│ Drivers / Daily Rides Offered        │ 15 / 15 rides    │ 30 / 30 rides    │ 75 / 75 rides    │
│ API Requests (Auth, Rides, Bookings) │ 300,000 reqs/mo  │ 600,000 reqs/mo  │ 1,500,000 reqs/mo│
│ Driver GPS Telemetry Pings (1/6 sec) │ 135,000 reqs/mo  │ 270,000 reqs/mo  │ 675,000 reqs/mo  │
│ Total Monthly Requests               │ 435,000 reqs/mo  │ 870,000 reqs/mo  │ 2,175,000 reqs/mo│
│ Total Data Transfer Out (DTO)        │ 1.8 GB / month   │ 3.5 GB / month   │ 8.5 GB / month   │
├──────────────────────────────────────┼──────────────────┼──────────────────┼──────────────────┤
│ **CloudFront DTO (1 TB Free Tier)**  │ **$0.00**        │ **$0.00**        │ **$0.00**        │
│ **CloudFront Requests (10M Free)**   │ **$0.00**        │ **$0.00**        │ **$0.00**        │
│ **Origin-to-CloudFront Transfer**    │ **$0.00**        │ **$0.00**        │ **$0.00**        │
│ **CloudFront Default ATS TLS Cert**  │ **$0.00**        │ **$0.00**        │ **$0.00**        │
│ **CloudFront Invalidation (1/deploy) │ **$0.00**        │ **$0.00**        │ **$0.00**        │
├──────────────────────────────────────┼──────────────────┼──────────────────┼──────────────────┤
│ Existing EC2 Host (`t4g.small`)      │ ~$12.26 / month  │ ~$12.26 / month  │ ~$12.26 / month  │
│ Existing Public IPv4 Address Fee     │ ~$3.65 / month   │ ~$3.65 / month   │ ~$3.65 / month   │
│ Existing RDS Instance (`db.t4g.micro`│ ~$13.14 / month  │ ~$13.14 / month  │ ~$13.14 / month  │
│ Existing RDS 30GB gp3 Storage        │ ~$3.45 / month   │ ~$3.45 / month   │ ~$3.45 / month   │
│ RDS 7-Day Backup Retention (Proposed)│ $0.00 (1-day)    │ ~$1.20 (7-day)   │ ~$1.20 (7-day)   │
├──────────────────────────────────────┼──────────────────┼──────────────────┼──────────────────┤
│ **TOTAL ESTIMATED MONTHLY AWS BILL** │ **~$32.50 / mo** │ **~$33.70 / mo** │ **~$33.70 / mo** │
│ **NET INCREMENTAL CLOUDFRONT COST**  │ **$0.00 / mo**   │ **$0.00 / mo**   │ **$0.00 / mo**   │
└──────────────────────────────────────┴──────────────────┴──────────────────┴──────────────────┘
```

> [!NOTE]
> **Cost Guarantee:** The incremental cost added by Amazon CloudFront is **strictly $0.00/month** across all three commuter tiers. CloudFront does not add any baseline hourly cost or operational minimum.

---

## 4. Issue 3: Cache and Session Security Audit

### 4.1 Preventing Cross-User Data Leakage & Cache Poisoning
In a multi-user carpooling application, caching dynamic API responses at the edge is a **catastrophic security vulnerability** (e.g. User B receiving User A's cached profile, bookings, or boarding OTP).

#### Path-Specific Cache Policy Matrix:
```
┌─────────────────────────┬──────────────────────┬──────────────────────┬──────────────────────┐
│ Path Pattern            │ Cache Policy         │ Origin Request Policy│ Viewer Protocol      │
├─────────────────────────┼──────────────────────┼──────────────────────┼──────────────────────┤
│ `/api/*`                │ **CachingDisabled**  │ **AllViewer**        │ HTTPS Only           │
│ `/health`               │ **CachingDisabled**  │ **AllViewer**        │ HTTPS Only           │
│ `/socket.io/*`          │ **CachingDisabled**  │ **AllViewer**        │ HTTPS Only           │
│ `/tracking/*`           │ **CachingDisabled**  │ **AllViewer**        │ HTTPS Only           │
│ `/sw.js`                │ **CachingDisabled**  │ **AllViewer**        │ HTTPS Only           │
│ `/index.html`, `/`      │ **CachingDisabled**  │ None                 │ Redirect HTTP to HTTPS│
│ `/assets/*` (Hashed)    │ **CachingOptimized** │ None                 │ Redirect HTTP to HTTPS│
│ `/icon-*.png` (Static)  │ **CachingOptimized** │ None                 │ Redirect HTTP to HTTPS│
└─────────────────────────┴──────────────────────┴──────────────────────┴──────────────────────┘
```

### 4.2 Critical Header Forwarding & Token Preservation
- **The CloudFront Authorization Stripping Trap:** By default, standard CloudFront cache policies **strip the `Authorization` header** before forwarding requests to the origin. If not explicitly overridden, NestJS receives unauthenticated requests and returns HTTP 401.
- **Remediation:** All dynamic behaviors (`/api/*`, `/socket.io/*`) **must attach the AWS-managed `Origin Request Policy: AllViewer`**, which guarantees that:
  - `Authorization: Bearer <jwt_token>` is forwarded intact.
  - `Cookie: ...` headers are forwarded intact.
  - Query strings (`?originLat=...&originLon=...`) are forwarded intact.
  - HTTP request methods (`GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE`) are all permitted.

### 4.3 Static Asset Isolation
- Vite compiles frontend bundles with cryptographic content hashes (e.g. `/assets/index-3a8f1b2c.js`).
- These immutable assets are cached at CloudFront edge POPs using `Managed-CachingOptimized` (TTL 1 year, Gzip/Brotli/Zstd compression).
- The root document `/index.html` is strictly non-cached (`Cache-Control: no-cache, no-store, must-revalidate`). When a new deployment occurs, clients immediately receive the new `index.html` pointing to new asset hashes with zero caching lag.

---

## 5. Issue 4: WebSocket and Web Push Compatibility

### 5.1 Socket.IO Polling & WebSocket Upgrade Lifecycle
Socket.IO executes a 2-stage handshake:
1. **Stage 1 (HTTP Long-Polling):** `GET /socket.io/?EIO=4&transport=polling`. Server responds with a session ID (`{"sid": "xyz123", "upgrades": ["websocket"], "pingInterval": 25000, "pingTimeout": 20000}`).
2. **Stage 2 (WebSocket Upgrade):** `GET /socket.io/?EIO=4&transport=websocket&sid=xyz123` with headers:
   - `Connection: Upgrade`
   - `Upgrade: websocket`
   - `Sec-WebSocket-Key: ...`
   - `Sec-WebSocket-Version: 13`

#### CloudFront Compatibility Verification:
- **CloudFront Behavior:** CloudFront natively supports the `Connection: Upgrade` and `Upgrade: websocket` headers.
- **Timeout Alignment:** CloudFront's default connection idle timeout is **30 seconds**. Socket.IO's internal heartbeat operates with `pingInterval: 25000` (25 seconds). Because heartbeats fire every 25 seconds, the WebSocket connection is kept active without hitting CloudFront's 30-second idle disconnect threshold.
- **Single-Node Stickiness:** Because all traffic routes to the single EC2 backend container, polling and upgrade requests hit the identical process.

### 5.2 Service Worker Scope & Cache Behavior
- `/sw.js` must be served with HTTP header `Service-Worker-Allowed: /` to control the root application scope.
- CloudFront must not cache `/sw.js`. Caddy sets:
  `Cache-Control: no-cache, no-store, must-revalidate, max-age=0`
- Browsers check `/sw.js` every 24 hours (or on page load) and will fetch updates immediately.

### 5.3 Physical Device Web Push Testing Requirements
While automated Playwright tests in Google Chrome proved Service Worker registration, notification permission grants, and notification rendering (`showNotification`), the following real-device manual verification is required during student onboarding:

| Device & OS | Browser | Key Operational Requirement to Test |
| :--- | :--- | :--- |
| **Android 13/14/15** | Google Chrome | System tray notification banner display and sound/vibration when screen is locked. |
| **Apple macOS Sonoma / Sequoia** | Safari | Notification prompt approval and banner display in macOS Notification Center. |
| **Apple iOS 16.4+ (iPhone)** | Mobile Safari | **Mandatory PWA Installation:** User must tap "Share -> Add to Home Screen". Verify push notification on iOS Lock Screen when app is closed. |
| **Windows 11** | Google Chrome / Edge | Notification banner display in Windows Action Center. |

---

## 6. Issue 5: Origin Protection & Ingress Hardening

### 6.1 AWS-Managed CloudFront Prefix List
- **Prefix List Identifier:** `com.amazonaws.global.cloudfront.origin-facing`
- **Rule Weight:** Consumes **55 rules** in the VPC Security Group (against the default quota of 60 rules per security group).
- **Security Impact:** Only IP addresses belonging to CloudFront global edge servers can establish TCP connections on port 80. All direct internet port scanners (Shodan, Censys) are dropped at the AWS hypervisor edge.

### 6.2 Secret Verification Header (`X-Origin-Verify`)
Because the CloudFront managed prefix list allows *any* CloudFront distribution to reach the IP, an application-layer defense is mandatory:
1. **Secret Generation:**
   ```bash
   CLOUDFRONT_ORIGIN_SECRET=$(openssl rand -hex 32)
   ```
   Generates a 256-bit high-entropy cryptographic token.
2. **Secure Storage:** Stored in AWS SSM Parameter Store at `/vit-carpool/production/CLOUDFRONT_ORIGIN_SECRET` (SecureString, encrypted via KMS).
3. **CloudFront Injection:** CloudFront automatically attaches `X-Origin-Verify: <secret>` to every origin request.
4. **Caddy Validation & Rejection:**
   ```caddy
   @not_cloudfront {
       not header X-Origin-Verify "{$CLOUDFRONT_ORIGIN_SECRET}"
   }
   respond @not_cloudfront "Direct origin access forbidden" 403
   ```
5. **Log Redaction:** Caddy access logging is configured to exclude request headers, preventing secret leakage in disk logs.

---

## 7. Issue 6: Operational Rollback & Safety Runbook

### 7.1 Rollback Timeline & Propagation Delays
If CloudFront exhibits an unexpected edge routing failure during the pilot launch:

```
[Incident Detected]
       │
       ▼ (T + 0 min)
[Step 1: Instant Network Severance]
  Delete TCP port 80 inbound rule from EC2 SG sg-0fbc32efb35b4b5ba.
  --> Ingress drops instantly at AWS hypervisor edge (< 10 seconds).
       │
       ▼ (T + 1 min)
[Step 2: Caddy Host Reversion]
  Update /opt/vit-carpool/docker-compose.yml to bind strictly to 127.0.0.1:80.
  Run: docker compose up -d.
  --> Caddy stops listening on public network interface (< 30 seconds).
       │
       ▼ (T + 2 min)
[Step 3: CloudFront Distribution Disable]
  aws cloudfront update-distribution --id <dist-id> --if-match <etag> ...
  --> Distribution state transitions to 'Disabled' (~1–3 minutes globally).
       │
       ▼ (T + 3 min)
[Complete Recovery Verified]
  Staging environment is 100% restored to private loopback state.
  Management access via AWS SSM i-05f093ca0e4468d34 remains fully active.
```

### 7.2 Preservation of Existing Access Paths
- Management access via **AWS Systems Manager (SSM) Session Manager** on instance `i-05f093ca0e4468d34` operates over an outbound HTTPS agent connection and **does not depend on security groups, Caddy, or CloudFront**.
- The existing staging deployment remains intact throughout.

---

## 8. Summary & Approval Gates

### 8.1 Exact AWS Infrastructure Mutations Requiring User Approval
Before any live deployment can occur, the user must explicitly approve:
1. **Creation of 1 CloudFront Distribution:** `AWS::CloudFront::Distribution` pointing to `ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com` on port 80 with custom header `X-Origin-Verify`.
2. **EC2 Security Group Rule Addition:** Adding inbound TCP Port 80 on `sg-0fbc32efb35b4b5ba` restricted to `com.amazonaws.global.cloudfront.origin-facing`.
3. **EC2 Configuration Update:** Updating `/opt/vit-carpool/Caddyfile` with `X-Origin-Verify` validation and binding port `0.0.0.0:80:80` in `docker-compose.yml`.
4. **RDS Backup Retention Increase:** Modifying `vit-carpool-prod-db` backup retention from 1 day to 7 days (~ $1.20/month).

### 8.2 Remaining Security Risks
- **CloudFront-to-Origin Link:** Path A uses HTTP over the private AWS backbone. While protected by CloudFront prefix lists and secret headers, it is not encrypted at the TLS layer. (If institutional policy mandates TLS, Path B via DuckDNS must be used).
- **Public Domain Appearance:** `dXXXXXXXX.cloudfront.net` is a generic CDN hostname. Users must be educated that this is the official VIT Chennai pilot URL.

### 8.3 Go / No-Go Recommendation
* **Recommendation:** **`GO FOR CLOUDFRONT CLOSED BETA PILOT`** (Subject to user approval of the 4 AWS changes).
* **Rationale:** CloudFront is the only zero-cost, AWS-native solution that permanently solves the ACME certificate blocklist, shields the origin from DDoS attacks, eliminates CORS preflight delays, and supports WebSockets and Web Push within the AWS Free Tier.

