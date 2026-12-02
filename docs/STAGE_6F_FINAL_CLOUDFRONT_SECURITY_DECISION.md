# Stage 6F: Final CloudFront Security, Encryption Feasibility, and Architectural Decision Review

**Project:** VIT Chennai Carpool  
**Target Architecture:** AWS CloudFront Edge + EC2 Origin (`i-05f093ca0e4468d34`, `t4g.small`, ap-southeast-2) + Private RDS (`vit-carpool-prod-db`, PostgreSQL 16)  
**Date:** November 11, 2026  
**Status:** **INDEPENDENT ARCHITECTURAL & SECURITY REVIEW COMPLETE (ASSESSMENT-ONLY)**  
**Constraint Adherence:** 100% Non-Mutating. Zero AWS resources provisioned, zero security group modifications, zero container restarts, zero DNS alterations, and zero costs incurred.

---

## 1. Executive Summary & Authoritative Verdict

Stage 6F delivers the definitive security and architectural assessment for the VIT Chennai Carpool staging deployment. Following the findings of Stages 6C, 6D, and 6E, this review rigorously addresses:
1. The physical and cryptographic reality of CloudFront-to-EC2 origin transit encryption.
2. The critical quota bottleneck discovered in EC2 Security Group `sg-0fbc32efb35b4b5ba`.
3. Complete and transparent cost accounting demonstrating why the AWS bill is ~$33/month rather than $0.
4. A multi-dimensional comparison of all viable edge-to-origin architectures.
5. An unambiguous **GO** determination for student beta testing under documented risk acceptances.

```
┌────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                       STAGE 6F VERDICT SUMMARY                                         │
├──────────────────────────┬─────────────────────────────────────────────────────────────────────────────┤
│ Final Decision           │ **GO FOR ARCHITECTURE OPTION A (CLOUDFRONT + DUAL-SHIELDED HTTP ORIGIN)**   │
├──────────────────────────┼─────────────────────────────────────────────────────────────────────────────┤
│ Core Security Rationale  │ Dual-layer shielding (AWS-Managed Prefix List + Cryptographic Secret Header)│
│                          │ eliminates public exposure while avoiding unstable third-party DNS reliance.│
├──────────────────────────┼─────────────────────────────────────────────────────────────────────────────┤
│ Accepted Risk            │ Origin transit unencrypted at Layer 7 across AWS internal fiber backbone.   │
├──────────────────────────┼─────────────────────────────────────────────────────────────────────────────┤
│ Incremental Cost         │ **$0.00 / month** (CloudFront adds $0.00; total AWS baseline bill ~$33.70/mo)│
├──────────────────────────┼─────────────────────────────────────────────────────────────────────────────┤
│ Critical Prerequisite    │ Must remove 15 legacy Cloudflare CIDR rules from sg-0fbc32efb35b4b5ba to     │
│                          │ prevent hitting the AWS 60-rule Security Group quota.                       │
└──────────────────────────┴─────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Issue 1: Independent Origin Encryption Verification

### 2.1 Cryptographic TLS vs. Network Isolation vs. AWS Backbone Routing

A rigorous security review requires dispelling misleading claims regarding cloud networking:
- **Network Isolation:** EC2 Security Groups and VPC route tables control which IP packets reach an interface. Isolation prevents unauthorized nodes from connecting to the host, but does **not** encrypt the data payload of authorized packets.
- **AWS Physical Backbone Routing:** Traffic between CloudFront edge Points of Presence (POPs) and the EC2 origin in Sydney (`ap-southeast-2`) travels over AWS-owned private fiber routes rather than public internet exchanges. AWS utilizes IEEE 802.1AE MACsec link-layer encryption on physical inter-datacenter links. However, **MACsec terminates at the physical switches** within the AWS Availability Zone. It is **not** an end-to-end transport layer security mechanism for the application.
- **Cryptographic Encryption (TLS 1.2/1.3):** End-to-end cryptographic encryption guarantees confidentiality and tamper-proof integrity between the application client and application server. **Plain HTTP over port 80 between CloudFront and EC2 is NOT cryptographically encrypted at Layer 7.**

> [!IMPORTANT]
> **Independent Finding:** If an attacker or insider were capable of tapping virtualization hypervisor memory or the internal software-defined network (Geneve/VXLAN encapsulation layers) within the AWS Availability Zone, plain HTTP payloads (including JWT session tokens and booking coordinates) would be readable in cleartext. For a closed university pilot, this risk is categorized as **Low to Negligible**, but must be explicitly documented as an accepted risk.

---

### 2.2 Why CloudFront Origin HTTPS Strictly Requires a Public Root Certificate

CloudFront acts as an autonomous TLS client when communicating with custom origins. Its behavior is strictly bound by AWS security specifications:

```
                      CLOUDFRONT ORIGIN TLS VALIDATION CHAIN
                      
  [ CloudFront POP ] ───────── TLS ClientHello ─────────▶ [ EC2 Origin (Port 443) ]
                     ◀──────── ServerHello + Cert ───────
  
  CloudFront Client Checks:
  ├── 1. Is Certificate Issued by Mozilla Root CA Store?
  │      ├── YES ──▶ Check Domain Name
  │      └── NO  ──▶ IMMEDIATE FATAL ERROR: HTTP 502 Bad Gateway ("Origin SSL Handshake Failed")
  │
  ├── 2. Does SAN Match CloudFront "Origin Domain Name"?
  │      ├── YES ──▶ Handshake Completes Successfully
  │      └── NO  ──▶ IMMEDIATE FATAL ERROR: HTTP 502 Bad Gateway
  │
  └── 3. Is Certificate Expired or Self-Signed?
         └── YES ──▶ IMMEDIATE FATAL ERROR: HTTP 502 Bad Gateway
```

1. **Rejection of Self-Signed / Internal Certificates:** CloudFront will **never** establish an HTTPS connection to an origin presenting a self-signed certificate, an untrusted enterprise CA, or an internal root certificate. The request immediately terminates at the edge with `HTTP 502 Bad Gateway` and header `X-Cache: Error from cloudfront`.
2. **ACM Non-Exportability:** Free AWS Certificate Manager (ACM) certificates cannot be exported to EC2 instances. ACM public certificates can only be bound directly to AWS managed resources (CloudFront distributions, ALBs, NLBs, or API Gateways).
3. **Public CA Blocklist on AWS Hostnames:** Public Certificate Authorities (Let's Encrypt, ZeroSSL, DigiCert) enforce policy rules prohibiting certificate issuance for shared cloud infrastructure hostnames (`*.compute.amazonaws.com`, `*.amazonaws.com`). Attempting ACME challenges returns `403 Forbidden: Policy forbids issuing for name`.
4. **AWS Private CA Cost:** Provisioning an AWS Private Certificate Authority costs **$400.00/month per CA**, which is completely unviable for this project and still rejected by CloudFront default validation.

---

### 2.3 CloudFront VPC Origins Evaluation

In late 2024, AWS introduced **CloudFront VPC Origins**, allowing distributions to route directly into private subnets without public internet transit. We evaluated this for our EC2 instance:

```
┌────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                 CLOUDFRONT VPC ORIGINS AUDIT                                   │
├──────────────────────────┬─────────────────────────────────────────────────────────────────────┤
│ Architectural Concept    │ CloudFront provisions internal VPC ENIs to route directly to EC2's  │
│                          │ private IP (10.0.1.249) inside private subnet subnet-05b63eb4c194bbba9│
├──────────────────────────┼─────────────────────────────────────────────────────────────────────┤
│ Billing Impact           │ **PAID SERVICE:** AWS charges $0.01 per hour (~$7.20 / month) for   │
│                          │ each VPC Origin + $0.01 per GB of data processed.                   │
├──────────────────────────┼─────────────────────────────────────────────────────────────────────┤
│ Encryption Reality       │ VPC Origins configured for HTTP still run plain HTTP. If configured │
│                          │ for HTTPS, **they still enforce Mozilla Root Store validation!**   │
├──────────────────────────┼─────────────────────────────────────────────────────────────────────┤
│ Verdict                  │ **NOT RECOMMENDED:** Increases monthly AWS spending by 22% ($7.20)  │
│                          │ without solving the origin TLS certificate validation problem.      │
└──────────────────────────┴─────────────────────────────────────────────────────────────────────┘
```

---

### 2.4 DuckDNS Evaluation: Mechanics, Reliability, and Operational Fragility

DuckDNS is a free dynamic DNS service providing public subdomains under `*.duckdns.org`.

#### Technical Mechanics:
- Because `duckdns.org` is registered on the **Public Suffix List (PSL)**, Let's Encrypt treats each third-level subdomain (e.g. `vit-carpool.duckdns.org`) as an independent administrative domain.
- Caddy on EC2 can execute HTTP-01 or TLS-ALPN-01 ACME challenges for `vit-carpool.duckdns.org` pointing to `3.25.245.55`.
- Let's Encrypt issues a genuine, publicly trusted X.509 certificate.
- CloudFront configures `Origin Domain Name: vit-carpool.duckdns.org` with `Origin Protocol Policy: HTTPS Only`. The TLS handshake succeeds 100%.

#### Operational & Reliability Risks:
| Risk Dimension | DuckDNS Assessment | Production Viability |
| :--- | :--- | :---: |
| **Infrastructure SLA** | 0% (Hobbyist project run by 2 individuals since 2011; no commercial SLA). | ⚠️ High Risk |
| **Historical Outages** | Experienced multiple DDoS attacks and extended DNS resolution downtime in 2022–2024. | ⚠️ High Risk |
| **Institutional Security Blocks** | Many university and corporate firewalls block `*.duckdns.org` by default because attackers frequently use free dynamic DNS for phishing and C2 relays. | ⚠️ Critical Risk |
| **Vendor Dependency** | Couples university production carpooling availability to an unmonitored third-party dynamic DNS service. | ⚠️ Unacceptable |

> [!NOTE]
> **Conclusion on Origin Encryption:** True cryptographic TLS to the EC2 origin without a custom domain is **only possible** via DuckDNS, but DuckDNS introduces unacceptable operational fragility and university firewall blocking risks. Therefore, **plain HTTP origin routing over the private AWS backbone with dual-layer shielding is the superior engineering decision for the closed beta**.

---

## 3. Issue 2: CloudFront Security & Quota Verification

### 3.1 Live Security Group Audit & Quota Collision Discovery

Our audit of the active EC2 Security Group `sg-0fbc32efb35b4b5ba` (`vit-carpool-ec2-sg`) revealed a **critical operational finding** that would cause deployment failure if ignored:

```
┌────────────────────────────────────────────────────────────────────────────────────────────────┐
│                           SECURITY GROUP QUOTA & RULE WEIGHT AUDIT                             │
├────────────────────────────────────────────────────────────────────────────────────────────────┤
│ Target Security Group ID:        sg-0fbc32efb35b4b5ba                                          │
│ VPC Default Inbound Rule Quota:  60 rules                                                      │
│ CloudFront Prefix List:          com.amazonaws.global.cloudfront.origin-facing                  │
│ CloudFront Prefix List Weight:   55 rules                                                      │
├────────────────────────────────────────────────────────────────────────────────────────────────┤
│ CURRENT ACTIVE INBOUND RULES IN sg-0fbc32efb35b4b5ba:                                          │
│ - Legacy Cloudflare IPv4 Rules (Port 443):  15 distinct CIDRs (e.g. 173.245.48.0/20, etc.)     │
│ - Legacy Web Rules (Port 80 / 443):          2 rules                                            │
│ - SSH Admin Rule (Port 22):                  1 rule                                             │
│ Total Current Inbound Rules:                18 rules                                           │
├────────────────────────────────────────────────────────────────────────────────────────────────┤
│ CALCULATION IF PREFIX LIST IS ADDED WITHOUT CLEANUP:                                           │
│ 18 existing rules + 55 prefix list rules = 73 RULES > 60 MAXIMUM QUOTA!                        │
│ Result: AWS API rejects modification with 'RulesPerSecurityGroupLimitExceeded'.                 │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

#### Mandatory Remediation Plan Prior to CloudFront Association:
1. **Purge Legacy Cloudflare CIDRs:** Because Cloudflare is completely decommissioned and no longer used, all 15 Cloudflare IPv4 ingress rules on port 443 must be deleted.
2. **Post-Cleanup Rule Count:**
   - SSH Admin (Port 22, restricted IP): 1 rule
   - CloudFront Origin Prefix List (Port 80): 55 rules
   - **Total Rules:** $1 + 55 = 56 \le 60$ rules.
   - Fits safely within the 60-rule quota without requiring an AWS Support quota increase.

---

### 3.2 Dual-Layer Shielding Architecture: `X-Origin-Verify`

Because the AWS-managed prefix list permits all CloudFront edge servers globally to reach port 80, any third-party AWS account could theoretically point their own CloudFront distribution at our EC2 IP and bypass edge controls.

To guarantee that **only our specific distribution** can reach the origin:

```
                               DUAL-LAYER ORIGIN SHIELDING
                               
   [ Unauthorized Viewer ] ──────▶ Direct Port 80 Probe ──────▶ [ AWS Hypervisor SG ]
                                                                      │ (Dropped if not from CF Edge)
                                                                      ▼
   [ Rogue CloudFront Dist ] ────▶ CF Edge ──▶ [ EC2 Caddy ] ──────▶ [ X-Origin-Verify Check ]
                                                    │                 │ (Lacks Secret Header)
                                                    │                 ▼
                                                    │           HTTP 403 Forbidden
                                                    │
   [ Legitimate Viewer ] ───────▶ OUR CloudFront Distribution (dXXXXXXXX.cloudfront.net)
                                        │
                                        │ (Injects X-Origin-Verify: <256-bit-random-secret>)
                                        ▼
                                  [ EC2 Caddy (Port 80) ]
                                        │
                                        ▼ (Header Verified)
                                  [ Reverse Proxy to API / Web / WS ]
```

1. **Secret Generation:**
   ```bash
   CLOUDFRONT_ORIGIN_SECRET=$(openssl rand -hex 32)
   ```
   Generates a cryptographically secure 256-bit token.
2. **KMS & Parameter Store Security:**
   Stored as `SecureString` in AWS SSM Parameter Store at `/vit-carpool/production/CLOUDFRONT_ORIGIN_SECRET`. Never hardcoded in git.
3. **Caddy Validation Snippet:**
   ```caddy
   @unauthorized {
       not header X-Origin-Verify "{$CLOUDFRONT_ORIGIN_SECRET}"
   }
   respond @unauthorized "Direct origin access forbidden" 403
   ```
4. **Log Masking:** Caddy logging formats explicitly redact the `X-Origin-Verify` request header to prevent credentials leaking to disk logs.

---

### 3.3 Dynamic API & Session Cache Poisoning Prevention

In a ridesharing platform, caching dynamic endpoints causes critical privacy leaks (e.g., Rider A seeing Rider B's ride booking, phone number, or boarding OTP).

#### Path Configuration Matrix:
| Path Pattern | Cache Policy | Origin Request Policy | Viewer Protocol | Cache Risk Mitigation |
| :--- | :--- | :--- | :--- | :--- |
| `/api/*` | **CachingDisabled** | **AllViewer** | HTTPS Only | Zero caching; all cookies, auth headers, and query strings passed intact. |
| `/socket.io/*` | **CachingDisabled** | **AllViewer** | HTTPS Only | Bypasses cache; supports HTTP polling and WebSocket upgrades. |
| `/health` | **CachingDisabled** | **AllViewer** | HTTPS Only | Real-time container health status directly from origin. |
| `/sw.js` | **CachingDisabled** | **AllViewer** | HTTPS Only | Ensures immediate browser service worker updates on deploy. |
| `/index.html` | **CachingDisabled** | None | Redirect HTTP to HTTPS | Ensures instant delivery of new frontend build asset hashes. |
| `/assets/*` | **CachingOptimized** | None | Redirect HTTP to HTTPS | Caches immutable hashed JS/CSS files at edge POPs (TTL 1 yr). |

---

### 3.4 WebSocket & Socket.IO Forwarding Integrity

1. **Protocol Upgrades:** CloudFront natively supports RFC 6455 WebSocket handshakes. Headers `Connection: Upgrade` and `Upgrade: websocket` are forwarded to Caddy, which proxies them to `vit_carpool_api:3000`.
2. **Heartbeat & Idle Disconnects:**
   - CloudFront Idle Timeout: **30 seconds**.
   - NestJS Gateway `pingInterval`: **25 seconds**, `pingTimeout`: **20 seconds**.
   - Because heartbeats exchange frames every 25 seconds, the WebSocket connection remains continuously active without edge disconnects.
3. **Authentication Forwarding:** Query string authentication tokens (used during initial Socket.IO handshakes: `/socket.io/?token=jwt...`) and `Authorization: Bearer` headers are 100% forwarded under the `AllViewer` origin request policy.

---

## 4. Issue 3: Complete Cost Validation & Non-Zero AWS Bill

It is an engineering error to describe this architecture as "permanently free." While CloudFront itself incurs **$0.00 incremental cost**, the AWS account pays for existing compute, storage, and networking baseline resources:

```
┌─────────────────────────────────────────────────────────────────────────────────────────────────┐
│                             COMPLETE ITEMIZED MONTHLY AWS BILL                                  │
├──────────────────────────────────┬──────────────────┬──────────────────┬────────────────────────┤
│ Service & Component              │ 50 Commuters     │ 100 Commuters    │ 250 Commuters          │
├──────────────────────────────────┼──────────────────┼──────────────────┼────────────────────────┤
│ **AWS CloudFront (Always Free)** │                  │                  │                        │
│ - Data Transfer Out (1 TB Free)  │ $0.00 (1.8 GB)   │ $0.00 (3.5 GB)   │ $0.00 (8.5 GB)         │
│ - HTTPS Requests (10M Free)      │ $0.00 (0.43M)    │ $0.00 (0.87M)    │ $0.00 (2.18M)          │
│ - Origin-to-CloudFront Transfer  │ $0.00 (Free)     │ $0.00 (Free)     │ $0.00 (Free)           │
│ - ATS Managed SSL Certificate    │ $0.00 (Free)     │ $0.00 (Free)     │ $0.00 (Free)           │
│ - Invalidation Requests (1/dep)  │ $0.00 (< 1000)   │ $0.00 (< 1000)   │ $0.00 (< 1000)         │
│ **CloudFront Subtotal**          │ **$0.00**        │ **$0.00**        │ **$0.00**              │
├──────────────────────────────────┼──────────────────┼──────────────────┼────────────────────────┤
│ **Baseline EC2 Infrastructure**  │                  │                  │                        │
│ - EC2 `t4g.small` (Sydney)       │ ~$12.26          │ ~$12.26          │ ~$12.26                │
│ - Public IPv4 Address (Active)   │ ~$3.65           │ ~$3.65           │ ~$3.65                 │
│ **EC2 Subtotal**                 │ **~$15.91**      │ **~$15.91**      │ **~$15.91**            │
├──────────────────────────────────┼──────────────────┼──────────────────┼────────────────────────┤
│ **Baseline RDS Infrastructure**  │                  │                  │                        │
│ - RDS `db.t4g.micro` (Sydney)    │ ~$13.14          │ ~$13.14          │ ~$13.14                │
│ - RDS 30GB gp3 Storage           │ ~$3.45           │ ~$3.45           │ ~$3.45                 │
│ - RDS 7-Day Backup Retention     │ ~$1.20           │ ~$1.20           │ ~$1.20                 │
│ **RDS Subtotal**                 │ **~$17.79**      │ **~$17.79**      │ **~$17.79**            │
├──────────────────────────────────┼──────────────────┼──────────────────┼────────────────────────┤
│ **TOTAL ESTIMATED MONTHLY BILL** │ **~$33.70 / mo** │ **~$33.70 / mo** │ **~$33.70 / mo**       │
│ **INCREMENTAL CLOUDFRONT COST**  │ **$0.00 / mo**   │ **$0.00 / mo**   │ **$0.00 / mo**         │
└──────────────────────────────────┴──────────────────┴──────────────────┴────────────────────────┘
```

> [!CAUTION]
> **Avoid Paid Features:** AWS WAF ($5/web ACL + $1/rule), AWS Private CA ($400/mo), and CloudFront Real-Time Kinesis Logs ($0.015/shard-hr) **must remain disabled**.

---

## 5. Issue 4: Final Architectural Comparison Matrix

We compared all candidate architectures across six operational dimensions:

```
┌────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                             ARCHITECTURAL OPTIONS COMPARISON MATRIX                                            │
├──────────────────────────┬─────────────────────────────┬─────────────────────────────┬───────────────────────────┬─────────────┤
│ Evaluation Dimension     │ Option A: CloudFront +      │ Option B: CloudFront +      │ Option C: CloudFront +    │ Option D:   │
│                          │ HTTP Origin (Dual Shielded) │ DuckDNS Origin + HTTPS      │ Private VPC Origin        │ ALB + ACM   │
├──────────────────────────┼─────────────────────────────┼─────────────────────────────┼───────────────────────────┼─────────────┤
│ **1. Security Posture**  │ **High** (DDoS protected,   │ **Moderate** (DDoS prot.,   │ **High** (Private subnet, │ **High**    │
│                          │ edge HTTPS, SG restricted)  │ but public DNS risk)        │ internal routing)         │ (Full TLS)  │
├──────────────────────────┼─────────────────────────────┼─────────────────────────────┼───────────────────────────┼─────────────┤
│ **2. Origin Encryption** │ None (Plain HTTP over AWS   │ **Full TLS 1.3**            │ None (HTTP) or Public CA  │ **Full TLS**│
│                          │ private fiber backbone)     │ (Let's Encrypt Public DV)   │ required for HTTPS        │ (AWS-native)│
├──────────────────────────┼─────────────────────────────┼─────────────────────────────┼───────────────────────────┼─────────────┤
│ **3. Incremental Cost**  │ **$0.00 / month**           │ **$0.00 / month**           │ **+$7.20 / month**        │ **+$16.20/m**│
│                          │ (100% Free Tier)            │ (Free Dynamic DNS)          │ (VPC Origin hourly fee)   │ (ALB fee)   │
├──────────────────────────┼─────────────────────────────┼─────────────────────────────┼───────────────────────────┼─────────────┤
│ **4. Operational         │ **Low** (Native AWS         │ **High** (External cron,    │ **Moderate** (ENI config, │ **Moderate**│
│    Complexity**          │ managed components)         │ dynamic DNS updates)        │ private subnet routing)   │ (Target Grp)│
├──────────────────────────┼─────────────────────────────┼─────────────────────────────┼───────────────────────────┼─────────────┤
│ **5. Setup Compatibility**│ **100% Compatible** with   │ **Fragile** (Univ filters   │ **Incompatible** without  │ Incompatible│
│                          │ existing single-node EC2    │ often block duckdns.org)    │ subnet restructuring      │ with budget │
├──────────────────────────┼─────────────────────────────┼─────────────────────────────┼───────────────────────────┼─────────────┤
│ **6. Rollback Velocity** │ **< 1 minute** (Drop SG     │ **< 1 minute** (Drop SG     │ **5-10 minutes**          │ 5 minutes   │
│                          │ rule; instance unaffected)  │ rule; instance unaffected)  │ (VPC Origin detach)       │ (ALB delete)│
└──────────────────────────┴─────────────────────────────┴─────────────────────────────┴───────────────────────────┴─────────────┘
```

---

## 6. Authoritative Final Decision & Risk Acceptance

### 6.1 Architectural Selection
**Architecture Option A (Amazon CloudFront with Default Hostname + Dual-Layer Shielded HTTP Origin)** is the officially selected architecture for the VIT Chennai Carpool closed beta pilot.

### 6.2 Formal Risk Acceptance Statement
By proceeding with Architecture Option A, the engineering team formally documents and accepts the following constraints for the closed beta:
1. **Unencrypted Origin Ingress:** Traffic between CloudFront edge POPs and the EC2 instance travels over HTTP (port 80). Confined strictly to AWS private fiber routing and shielded by Security Group IP filtering and a 256-bit cryptographic secret header.
2. **Generic CDN Hostname:** The public application URL will be `https://dXXXXXXXX.cloudfront.net`. Beta testers will be instructed that this is the verified staging hostname for the VIT Chennai pilot.
3. **Budget Commitment:** The account sustains the existing ~$33.70/month baseline AWS running costs (EC2, IPv4, RDS, Backups).

---

## 7. Pre-Student Real-Device Testing Checklist

Before distributing the CloudFront URL to the 50 pilot students, the following real-device verification protocol must be executed:

- [ ] **1. CloudFront HTTPS & Security Group Verification:**
  - Access `https://dXXXXXXXX.cloudfront.net` in browser. Verify valid Amazon Trust Services TLS lock.
  - Attempt direct HTTP connection to `http://3.25.245.55:80` from an external network. Verify connection is rejected or timed out by EC2 Security Group.
  - Attempt curl with forged header to verify Caddy drops unauthorized traffic with HTTP 403.
- [ ] **2. WebSocket Real-Time Tracking Verification:**
  - Open ride tracking map on two separate mobile devices.
  - Emit driver GPS coordinate update via driver interface.
  - Verify rider map receives coordinate update in < 250ms via WebSocket without polling fallback.
  - Verify connection remains alive past 30 seconds without edge disconnects.
- [ ] **3. Web Push Real-Device Delivery Verification:**
  - **Android (Chrome):** Complete booking; driver accepts ride. Verify system tray push notification appears with audible alert.
  - **iOS 16.4+ (Mobile Safari):** Install app to Home Screen via "Add to Home Screen". Trigger booking notification. Verify banner appears on iOS lock screen.
  - **macOS / Windows:** Verify native OS desktop notification displays and persists in Notification Center.
- [ ] **4. Cache Poisoning & Session Isolation Verification:**
  - User A logs in; inspect response headers on `/api/v1/auth/me` and `/api/v1/rides/my-rides`.
  - Verify headers contain `Cache-Control: no-cache, no-store, must-revalidate` and CloudFront header `X-Cache: Miss from cloudfront`.
  - User B accesses platform simultaneously; verify User B receives unique session data with zero cross-contamination.

---

## 8. Rollback Runbook (Zero-Data-Loss Ingress Severance)

If any unexpected edge routing anomaly or security concern arises during the beta pilot:

```bash
# STEP 1: INSTANT HYPERVISOR SEVERANCE (< 10 seconds)
# Delete port 80 inbound rule from sg-0fbc32efb35b4b5ba
aws ec2 revoke-security-group-ingress \
  --group-id sg-0fbc32efb35b4b5ba \
  --protocol tcp \
  --port 80 \
  --prefix-list-id pl-58a04531

# STEP 2: RESTRICT CADDY TO LOOPBACK (< 30 seconds)
# In /opt/vit-carpool/docker-compose.yml on EC2:
# Revert port binding from "80:80" to "127.0.0.1:80:80"
docker compose up -d caddy

# STEP 3: DISABLE CLOUDFRONT DISTRIBUTION (< 2 minutes)
aws cloudfront get-distribution-config --id <DIST_ID> > /tmp/dist_cfg.json
# Set "Enabled": false in configuration JSON
aws cloudfront update-distribution \
  --id <DIST_ID> \
  --if-match <ETAG> \
  --distribution-config file:///tmp/dist_cfg.json
```
*Result:* Staging environment immediately returns to private loopback isolation. Backend database and application state remain 100% intact. Management via AWS SSM Session Manager is uninterrupted.

---

## 9. Final Recommendation: GO / NO-GO Verdict

### Final Verdict: **`GO FOR ARCHITECTURE OPTION A`**

**Summary of Approval Prerequisites for Next Phase:**
1. Approve EC2 Security Group cleanup (removing 15 legacy Cloudflare rules from `sg-0fbc32efb35b4b5ba`).
2. Approve CloudFront distribution provisioning pointing to EC2 origin with `X-Origin-Verify` secret injection.
3. Approve binding Caddy to port 80 with secret validation.
4. Execute the pre-student real-device verification checklist.

*No infrastructure changes, security group mutations, or CloudFront distributions were created during this turn.*

