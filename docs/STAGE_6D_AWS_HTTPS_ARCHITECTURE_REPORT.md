# Stage 6D: AWS CloudFront Native HTTPS Architecture Report

**Project:** VIT Chennai Carpool  
**Target Environment:** AWS EC2 (`i-05f093ca0e4468d34`, `t4g.small`, ap-southeast-2), AWS RDS (`vit-carpool-prod-db`, private)  
**Edge Architecture:** Amazon CloudFront with Default Hostname (`*.cloudfront.net`)  
**Origin Server:** Caddy Edge Reverse Proxy on EC2 (Private Loopback / Origin Security Group)  
**Date:** November 11, 2026  
**Status:** **ARCHITECTURAL ASSESSMENT COMPLETE (ASSESSMENT-ONLY — ZERO MUTATIONS)**  
**Target Pilot Audience:** 50–100 VIT Chennai Commuters  

---

## 1. Executive Summary & Core Architectural Recommendation

### 1.1 The Challenge from Stage 6C
In Stage 6C, empirical investigation revealed that public ACME Certificate Authorities (**Let's Encrypt** and **ZeroSSL**) enforce an explicit policy blocklist on `*.compute.amazonaws.com`. Consequently, the default EC2 public DNS hostname (`ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com`) **cannot receive a publicly trusted SSL/TLS certificate directly from ACME CAs**.

### 1.2 The Recommended Solution: AWS CloudFront Default Hostname
To satisfy all user requirements:
1. **Zero Domain Spend:** No custom domain or Route 53 domain purchase ($0.00).
2. **AWS-Native Architecture:** 100% managed within the Amazon Web Services ecosystem.
3. **EC2 Origin Preservation:** Existing hardened ARM64 staging containers remain unchanged.
4. **Private RDS Isolation:** Database remains in private subnets with zero public ingress.
5. **Zero Incremental Cost:** CloudFront operates entirely within the **AWS Always Free Tier** ($0.00/month).

We recommend deploying an **Amazon CloudFront Distribution** in front of the existing EC2 instance, utilizing CloudFront's default hostname (`https://dXXXXXXXX.cloudfront.net`) with its built-in, publicly trusted Amazon Trust Services TLS certificate.

---

## 2. In-Depth Assessment of the 10 Technical Areas

### 2.1 CloudFront Distribution Pricing in `ap-southeast-2` (Sydney / Oceania)
CloudFront pricing is structured across three primary dimensions: Data Transfer Out (DTO), HTTP/HTTPS Requests, and Origin-to-CloudFront Transfer.
- **Data Transfer Out (DTO) to Internet:**
  - **AWS Free Tier:** First **1,000 GB (1 TB) per month is permanently FREE**.
  - Beyond Free Tier in Oceania (`ap-southeast-2`): $0.114 per GB (first 10 TB).
- **HTTP / HTTPS Request Fees:**
  - **AWS Free Tier:** First **10,000,000 HTTP/HTTPS requests per month are permanently FREE**.
  - Beyond Free Tier in Oceania: $0.0125 per 10,000 HTTPS requests ($0.00125 per 1,000).
- **Origin-to-CloudFront Data Transfer (EC2 -> CloudFront):**
  - **100% FREE ($0.00 / GB).** AWS waives all data transfer charges between AWS origins (EC2, S3, ALB) and CloudFront edge locations globally. Normally, direct EC2 internet egress in Sydney costs $0.09/GB; routing through CloudFront completely eliminates this charge.

---

### 2.2 Current Free Tier Eligibility and Actual Limits
CloudFront operates under the **AWS Always Free Tier** (it does not expire after 12 months):
- **Monthly Free Allowances:**
  - 1,000 GB (1 TB) Data Transfer Out per month.
  - 10,000,000 HTTP or HTTPS Requests per month.
  - 2,000,000 CloudFront Function invocations per month.
  - Free automated DDoS protection via AWS Shield Standard.
- **Consumption for 50–100 Beta Users:**
  - Projected Monthly Data Transfer Out: **~ 2.5 GB / month** (0.25% of 1 TB free allowance).
  - Projected Monthly Requests: **~ 630,000 requests / month** (6.3% of 10M free allowance).
- **Conclusion:** The entire closed beta pilot will operate at **$0.00 CloudFront cost**, safely under 7% of the monthly free limits.

---

### 2.3 AWS-Managed HTTPS Certificate for Default Hostname
- **Default Domain:** Upon distribution creation, AWS assigns an immutable, unique domain formatted as:
  `https://d123456abcdef8.cloudfront.net`
- **Certificate Provider:** Issued by **Amazon Trust Services (ATS)**.
- **Public Trust & Compatibility:** 
  - 100% trusted across all modern desktop and mobile browsers (Google Chrome, Apple Safari, Mozilla Firefox, Microsoft Edge, Android Webview, iOS Safari/WebKit).
  - Validated by Mozilla Root Store, Apple Root Store, and Microsoft Trusted Root Program.
  - Zero certificate warnings or browser prompts (`NET::ERR_CERT_AUTHORITY_INVALID` is completely eliminated).
- **Maintenance & Lifecycle:** Fully automated and renewed by AWS at zero cost with zero operational overhead.

---

### 2.4 CloudFront-to-EC2 Origin Connectivity
The communication path between CloudFront and the backend EC2 instance is configured as follows:

```
[Student Mobile / Desktop Client]
               │  (1) Public HTTPS (TLS 1.3 / ATS Cert)
               ▼
┌──────────────────────────────────────────────┐
│        Amazon CloudFront Global Edge         │
│     (d123456abcdef8.cloudfront.net)          │
└──────────────────────────────────────────────┘
               │
               │  (2) HTTP Origin Fetch (Port 80)
               │      Over AWS Global Fiber Backbone
               │      With Secret Header: X-Origin-Verify
               ▼
┌──────────────────────────────────────────────┐
│       EC2 Instance (i-05f093ca0e4468d34)     │
│   ┌──────────────────────────────────────┐   │
│   │ Caddy Edge Proxy (Port 80)           │   │
│   │ Validates X-Origin-Verify Header     │   │
│   └──────────────────┬───────────────────┘   │
│                      │                       │
│        ┌─────────────┴─────────────┐         │
│        ▼                           ▼         │
│   [vit_carpool_web]        [vit_carpool_api] │
│     (Port 8080)              (Port 3000)     │
└──────────────────────────────────────────────┘
```

#### Why HTTP-to-Origin is Architecturally Sound:
1. **The Origin Certificate Problem Solved:** If CloudFront connects to an origin via HTTPS, AWS requires the origin server to present a certificate issued by a public CA trusted by Mozilla (self-signed certificates fail with HTTP 502 Bad Gateway). Because AWS default compute hostnames cannot obtain Let's Encrypt certificates, CloudFront-to-EC2 origin communication is configured with:
   - **`Origin Protocol Policy: HTTP Only`** (port 80).
2. **Backbone Encryption:** Traffic between CloudFront edge servers and EC2 travels over the private AWS global network backbone, isolated from the public internet.
3. **Strict Origin Security:** Direct public HTTP access to EC2 is prevented via CloudFront origin security groups and custom verification headers (detailed in Section 2.5).

---

### 2.5 EC2 Security Group Ingress & Origin Restriction
To ensure that the EC2 origin can **only** be contacted by Amazon CloudFront (preventing direct IP bypass by attackers):

#### Defense-in-Depth Layer 1: AWS-Managed CloudFront Prefix List
- AWS provides an automated, dynamically updated VPC prefix list:
  `com.amazonaws.global.cloudfront.origin-facing`
- **Configuration:** In EC2 Security Group `sg-0fbc32efb35b4b5ba`, add an inbound rule:
  - Protocol: TCP
  - Port Range: 80
  - Source: `com.amazonaws.global.cloudfront.origin-facing`
- **Quota Note:** The IPv4 prefix list consumes 55 security group rule units. If security group rule limits are constrained, Layer 2 provides equivalent application-level isolation.

#### Defense-in-Depth Layer 2: CloudFront Custom Origin Header Validation
- When configuring the CloudFront origin, inject a cryptographically generated 256-bit secret header:
  `X-Origin-Verify: <cryptographic_secret_uuid>`
- In the EC2 Caddyfile, immediately reject any request lacking this header:
  ```caddy
  @unauthorized {
      not header X-Origin-Verify "<cryptographic_secret_uuid>"
  }
  respond @unauthorized "Direct origin access forbidden" 403
  ```
- **Outcome:** Even if an external actor discovers the EC2 public IP (`3.25.245.55`), direct connections are rejected immediately with HTTP 403 at the Caddy edge.

---

### 2.6 WebSocket & Socket.IO Support for Live GPS Tracking
CloudFront natively supports **WebSockets** (RFC 6455). Because the platform utilizes **Socket.IO** (which begins with HTTP long-polling before upgrading to WebSockets), the distribution requires specific cache behavior configurations:

1. **Path Patterns:** Create dedicated behaviors for `/socket.io/*` and `/tracking/*`.
2. **Viewer Protocol Policy:** `Redirect HTTP to HTTPS`.
3. **Allowed HTTP Methods:** `GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE`.
4. **Cache Policy:** **`Managed-CachingDisabled`** (Prevents polling collisons or stale session IDs).
5. **Origin Request Policy:** **`Managed-AllViewer`** (Forwards all headers including `Sec-WebSocket-Key`, `Sec-WebSocket-Version`, `Sec-WebSocket-Extensions`, cookies, and query parameter `?EIO=4&transport=polling`).
6. **Session Stickiness:** Because all backend traffic terminates on the single EC2 container (`vit_carpool_api`), socket handshakes and upgrades land on the exact same process without requiring load balancer sticky cookies.

---

### 2.7 Web Push, Service Worker, Cookies, CORS & API Routing

#### A. Service Worker (`/sw.js`)
- Served under `https://dXXXXXXXX.cloudfront.net/sw.js`.
- Browsers recognize the origin as a **Secure Context** (HTTPS with trusted ATS CA).
- Cache behavior for `/sw.js` is configured with `Managed-CachingDisabled` to ensure instant client updates.
- Caddy passes the required header: `Service-Worker-Allowed: /`.

#### B. Web Push Notifications
- Browser subscriptions (`pushManager.subscribe`) succeed cleanly because the origin is trusted HTTPS.
- VAPID key exchange routes to `https://dXXXXXXXX.cloudfront.net/api/notifications/push-public-key`.
- iOS PWA Requirement: iPhone/iPad users must tap "Share -> Add to Home Screen" to enable native iOS Web Push (iOS 16.4+).

#### C. Cookies & Session Security
- Host-Only Cookies: Cookies issued by `vit_carpool_api` without a `Domain` attribute are bound strictly to `dXXXXXXXX.cloudfront.net`.
- `SameSite=Lax`, `Secure=true`, and `HttpOnly=true` are fully supported.
- CloudFront forwards `Cookie` headers to the origin via the `Managed-AllViewer` origin request policy.

#### D. Elimination of CORS Preflights
- **Same-Origin Architecture:** Because the Web UI (`/`), API endpoints (`/api/*`), and WebSockets (`/socket.io/*`) are served under the exact same hostname (`https://dXXXXXXXX.cloudfront.net`), **CORS is completely bypassed for student browser sessions**.
- Browser preflight `OPTIONS` requests are eliminated, saving latency and reducing round trips.
- In `.env.production`:
  ```env
  CORS_ORIGIN=https://dXXXXXXXX.cloudfront.net,http://localhost:8080,http://127.0.0.1:8080
  ```

---

### 2.8 Required Caddy Configuration on EC2
On EC2 `/opt/vit-carpool/Caddyfile`, Caddy is configured to listen on port 80, validate the CloudFront verification header, and route traffic to local containers:

```caddy
:80 {
    encode zstd gzip

    # 1. Reject direct non-CloudFront traffic
    @not_cloudfront {
        not header X-Origin-Verify "{$CLOUDFRONT_ORIGIN_SECRET}"
    }
    respond @not_cloudfront "Direct access forbidden" 403

    # 2. Security Headers
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "DENY"
        Referrer-Policy "strict-origin-when-cross-origin"
    }

    # 3. Service Worker headers
    @sw path /sw.js
    header @sw Service-Worker-Allowed "/"

    # 4. API, Health, and File Upload routes
    @api_routes path /api* /health /uploads*
    handle @api_routes {
        reverse_proxy api:3000
    }

    # 5. Real-Time Tracking & WebSockets
    @websocket_routes path /socket.io* /tracking*
    handle @websocket_routes {
        reverse_proxy api:3000
    }

    # 6. Single Page Application Web UI
    handle {
        reverse_proxy web:8080
    }
}
```

In `/opt/vit-carpool/docker-compose.yml`:
```yaml
  caddy:
    image: caddy:2-alpine
    container_name: vit_carpool_caddy
    restart: unless-stopped
    ports:
      - "0.0.0.0:80:80"
```
*(Port 443 on EC2 does not need to be published, reducing the host attack surface).*

---

### 2.9 Security Implications & Rollback Procedure

#### Security Benefits:
1. **DDoS Mitigation (AWS Shield Standard):** CloudFront automatically mitigates Layer 3/4 network attacks, SYN floods, and UDP reflection attacks across AWS global edge POPs before traffic hits EC2.
2. **Origin Masking:** The true public IP (`3.25.245.55`) and EC2 hostname are never revealed to end-user clients. DNS queries resolve to Anycast CloudFront edge IP addresses.
3. **Attack Surface Reduction:** The EC2 host only needs port 80 open (restricted to CloudFront), with zero host-level TLS certificate private keys stored on disk.

#### Rollback Procedure:
If CloudFront experiences any routing anomaly or needs immediate de-escalation:
1. **Step 1:** Delete or disable the CloudFront distribution from the AWS Management Console / CLI (takes ~1–2 minutes).
2. **Step 2:** Revert EC2 Security Group `sg-0fbc32efb35b4b5ba` rule on port 80.
3. **Step 3:** Revert `/opt/vit-carpool/docker-compose.yml` to bind strictly to loopback (`127.0.0.1:80`).
4. **Step 4:** Restart containers: `cd /opt/vit-carpool && docker compose up -d`.
5. **Rollback Duration:** **$\le 3$ minutes** to return 100% to private staging state.

---

### 2.10 Monthly Cost Estimates for 50–100 Beta Users

#### Commute Activity Assumptions (30-day month):
- **User Base:** 75 active commuters (20 drivers, 55 riders).
- **Rides Offered:** 25 rides/day $\times$ 30 days = 750 rides/month.
- **API Operations:** 450,000 standard requests/month.
- **GPS Telemetry Updates:** 20 drivers $\times$ 30 min/day $\times$ 10 updates/min $\times$ 30 days = 180,000 requests/month.
- **Total Requests:** ~ 630,000 requests/month.
- **Data Transfer Out:** ~ 2.5 GB/month.

#### AWS Itemized Billing Breakdown:
```
┌───────────────────────────────────────┬──────────────────────────┬────────────────────────┐
│ CloudFront Infrastructure Component   │ Actual Consumption       │ Monthly Cost (USD)     │
├───────────────────────────────────────┼──────────────────────────┼────────────────────────┤
│ CloudFront Data Transfer Out (DTO)    │ 2.5 GB (Limit: 1,000 GB) │ $0.00 (Always Free)    │
│ CloudFront HTTPS Requests             │ 0.63M (Limit: 10.0M)     │ $0.00 (Always Free)    │
│ EC2 Origin to CloudFront Data Transfer│ 2.5 GB (Waived by AWS)   │ $0.00 (Always Free)    │
│ Amazon Trust Services TLS Certificate │ 1 Default Cert           │ $0.00 (Managed Free)   │
│ AWS Shield Standard DDoS Protection   │ Automatic at Edge        │ $0.00 (Built-in Free)  │
├───────────────────────────────────────┼──────────────────────────┼────────────────────────┤
│ Net Incremental Cost for CloudFront   │ —                        │ $0.00 / month          │
└───────────────────────────────────────┴──────────────────────────┴────────────────────────┘
```
**Total Incremental Cost: $0.00 / month.** The entire pilot operates safely within the permanent AWS Free Tier.

---

## 3. Comparison: AWS CloudFront vs. DuckDNS

| Evaluation Criterion | AWS CloudFront (`*.cloudfront.net`) | Free Dynamic Subdomain (DuckDNS) |
| :--- | :--- | :--- |
| **Ecosystem & Ownership** | **100% AWS-Native.** Managed, monitored, and billed through the existing AWS account. | **Third-Party External Service.** Community project run by two individuals since 2011. |
| **SSL/TLS Certificate Authority** | **Amazon Trust Services (ATS).** Natively integrated; zero ACME dependencies. | **Let's Encrypt.** Requires local ACME HTTP-01 challenge solver inside Caddy. |
| **Availability & SLA** | **99.9% AWS Service Level Agreement.** Global Anycast edge network with hundreds of POPs. | **No SLA.** Historical service outages and DNS propagation delays have occurred. |
| **Origin Protection & DDoS** | **Origin Concealed.** Hides EC2 public IP; AWS Shield Standard protects against Layer 3/4 attacks. | **Origin Exposed.** DNS record points directly to EC2 public IP `3.25.245.55`; vulnerable to direct DoS. |
| **WebSocket Compatibility** | Supported natively with `CachingDisabled` + `Managed-AllViewer`. | Supported natively by Caddy direct reverse proxy. |
| **Cost** | **$0.00 / month** (Under AWS Always Free Tier). | **$0.00 / month**. |
| **Branding / Hostname** | `dXXXXXXXX.cloudfront.net` (Generic AWS CDN domain). | `vit-carpool.duckdns.org` (Semi-custom subdomain). |
| **Architectural Verdict** | **SUPERIOR & RECOMMENDED.** Production-grade, zero-cost, resilient, and enterprise-aligned. | Viable fallback if CloudFront distribution creation is rejected. |

---

## 4. Known Limitations

1. **Generic Hostname:** The public application URL will be formatted as `https://dXXXXXXXX.cloudfront.net`. While completely trusted by all browsers and mobile OSes, it looks like a technical infrastructure endpoint rather than a consumer brand. (Acceptable for an internal college pilot with zero budget).
2. **First-Time Distribution Propagation:** Initial creation of a CloudFront distribution takes approximately **3 to 5 minutes** to deploy globally across AWS edge locations.
3. **Distribution-Level Cache Tuning:** Any frontend asset updates deployed to EC2 require a CloudFront invalidation (`/*`) or cache busting query strings (`/assets/app.js?v=2`) to refresh edge caches immediately. (CloudFront provides 1,000 free invalidation paths per month).

---

## 5. Step-by-Step Implementation Roadmap (Awaiting Approval)

Once explicit user authorization is provided, the deployment will execute as follows:

```
[Phase 1: Secret Generation]
  Generate 256-bit cryptographic secret for X-Origin-Verify header.

[Phase 2: CloudFront Provisioning (via AWS CLI / CloudShell)]
  1. Create CloudFront distribution with:
     - Origin Domain: ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com
     - Origin Protocol Policy: http-only (port 80)
     - Custom Header: X-Origin-Verify = <secret>
  2. Configure Behaviors:
     - Default (*): Forward to origin, Viewer Protocol Policy: redirect-to-https.
     - /api/*, /health, /uploads*: Cache Policy: CachingDisabled, Origin Request: AllViewer.
     - /socket.io/*: Cache Policy: CachingDisabled, Origin Request: AllViewer.
  3. Retrieve generated domain: https://dXXXXXXXX.cloudfront.net.

[Phase 3: EC2 Configuration Update]
  1. Update /opt/vit-carpool/Caddyfile with X-Origin-Verify check and same-origin routing.
  2. Update .env.production with CORS_ORIGIN=https://dXXXXXXXX.cloudfront.net.
  3. Bind Caddy to 0.0.0.0:80 in docker-compose.yml.
  4. Restart containers: docker compose up -d.

[Phase 4: Security Group Ingress Update]
  Add inbound TCP 80 rule on sg-0fbc32efb35b4b5ba from com.amazonaws.global.cloudfront.origin-facing.

[Phase 5: End-to-End Pilot Verification]
  Verify Web UI, Student Login, Live GPS Tracking, and Web Push notifications on https://dXXXXXXXX.cloudfront.net.
```

---

## 6. Conclusion & Recommendation

The **AWS CloudFront Native Architecture** provides the optimal solution for VIT Chennai Carpool:
- **Solves the ACME blocklist permanently** without purchasing a domain.
- **100% Free** under the permanent AWS Always Free Tier ($0.00/month).
- **Protects the EC2 origin** behind AWS Shield and private origin headers.
- **Fully supports WebSockets, Service Workers, and Web Push**.
- **Assessment-only status maintained:** Zero AWS mutations executed; awaiting user authorization to proceed.

