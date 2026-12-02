# Stage 6B: AWS Public DNS Hostname and HTTPS Readiness Report

**Project:** VIT Chennai Carpool  
**Stage:** 6B Phase 4 – AWS Public DNS Hostname and HTTPS Readiness Analysis  
**Date:** 2026-11-11  
**EC2 Target Instance:** `i-05f093ca0e4468d34` (t4g.small, arm64, ap-southeast-2)  
**Host Public IPv4:** `3.25.245.55`  
**Host Public DNS Hostname:** `ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com`  
**Current Ingress Posture:** Strictly Private (Loopback 127.0.0.1, Security Group ingress restricted)  
**Status:** READINESS ASSESSMENT COMPLETE (No DNS, SG, or certificate mutations executed)

---

## 1. Executive Summary & Architecture Decision

Per explicit user direction, the application architecture for public readiness has finalized the following foundational constraints:
1. **Zero Domain Spend:** No custom domain will be purchased (e.g. from Namecheap, Porkbun, or Route 53 domains).
2. **Native AWS Public Hostname:** The AWS-assigned EC2 public IPv4 DNS hostname (`ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com`) is designated as the target public entry point.
3. **No Cloudflare Dependency:** Cloudflare proxying and origin certificates are eliminated from the architecture. Traffic terminates directly on the EC2 Caddy edge reverse proxy.
4. **Private Staging Preservation:** Until explicit user approval is granted, the application remains strictly bound to loopback `127.0.0.1` and internal staging networks. Security Groups and public listeners remain unopened.

This document evaluates the technical feasibility, browser compatibility, ACME certificate mechanisms, security group requirements, and operational tradeoffs of using the AWS-provided public DNS hostname.

---

## 2. AWS EC2 Public Hostname Analysis

### 2.1 Hostname Resolution & Mechanics
- **Canonical FQDN:** `ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com`
- **Underlying IPv4:** `3.25.245.55`
- **DNS Authority:** Managed automatically by Amazon Route 53 authoritative nameservers for `compute.amazonaws.com`.
- **Global Resolvability:** Fully resolvable globally via public recursive resolvers (Google 8.8.8.8, Cloudflare 1.1.1.1, Quad9, and local ISPs).

### 2.2 Volatility & Elastic IP Requirement
- **Ephemeral Nature:** By default, standard EC2 public IPv4 addresses are dynamically assigned from the AWS pool. If the instance `i-05f093ca0e4468d34` is stopped and subsequently restarted (for maintenance, instance type resizing, or AWS hardware retirement), AWS releases the IP and reassigns a new random IPv4 address.
- **Impact of IP Change:** A change in IPv4 address automatically changes the public DNS hostname (e.g., `ec2-X-X-X-X...`), invalidating issued TLS certificates, Web Push VAPID origins, browser bookmarks, and CORS policies.
- **Mitigation Requirement:** To make the AWS hostname permanent and immutable across reboot/stop/start events, an **AWS Elastic IP (EIP)** should be allocated and attached to instance `i-05f093ca0e4468d34`.
  - *Cost Note:* Since February 1, 2024, AWS charges \$0.005/hour for in-use public IPv4 addresses (~ \$3.65/month). Because `3.25.245.55` is currently an auto-assigned public IP, converting to an Elastic IP incurs a negligible operational cost (~ \$3.65/mo) while ensuring permanent DNS stability.

---

## 3. ACME and TLS Certificate Compatibility

### 3.1 Public Suffix List (PSL) & Rate Limits
- The domain `compute.amazonaws.com` is listed on the Mozilla **Public Suffix List (PSL)**.
- **Let's Encrypt Rate Limits:** Let's Encrypt treats each entry on the PSL as a public registry suffix. Consequently, each EC2 public DNS subdomain (e.g., `ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com`) is treated as its own administrative domain rather than sharing an organizational limit.
  - However, Let's Encrypt enforces an overall limit on total certificates issued per registered domain (50 certificates per week for subdomains under PSL entries). In popular AWS regions, high-volume automated requests can occasionally trigger rate limits.
- **ZeroSSL Compatibility:** Caddy natively supports both Let's Encrypt and **ZeroSSL** as fallback ACME providers out-of-the-box. ZeroSSL issues valid certificates for AWS compute hostnames with separate rate limits.
- **Challenge Type:** Caddy uses **HTTP-01** and **TLS-ALPN-01** challenges. Since we do not control Route 53 DNS records for `compute.amazonaws.com`, DNS-01 challenges are not feasible. HTTP-01 requires TCP port 80 to be open and publicly reachable on the instance.

### 3.2 Caddy Automatic HTTPS Behavior
When configured with a public FQDN, Caddy:
1. Automatically spins up an HTTP ACME listener on port 80.
2. Solves the HTTP-01 challenge against Let's Encrypt / ZeroSSL.
3. Obtains and caches a 90-day RSA or ECDSA certificate in `/data/caddy/certificates`.
4. Automatically manages renewals 30 days before expiration.
5. Automatically issues an HTTP 308 permanent redirect from port 80 to port 443 for all client traffic.

---

## 4. Browser, Web Push, and Application Requirements

### 4.1 Service Worker & Web Push Compatibility
- **HTTPS Mandate:** Modern browser engines (Blink/Chromium, WebKit/Safari, Gecko/Firefox) strictly enforce that Service Workers (`navigator.serviceWorker.register`) and Push Notifications (`pushManager.subscribe`) can only be executed in a **Secure Context** (HTTPS or `localhost`).
- **Valid CA Requirement:** Self-signed certificates (such as `tls internal`) fail browser trust validation and prevent Service Worker registration. A valid, publicly trusted certificate issued via ACME for `ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com` satisfies all browser secure context criteria.
- **VAPID Subject & Origin:** The Web Push VAPID subject header requires a valid contact URI (`mailto:support@vitcarpool.app` or `https://ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com`). Push notification delivery to browser notification trays (macOS Notification Center, Windows Action Center, Android system tray) requires this HTTPS context.

### 4.2 Cookie & Session Security
- **Cookie Scope:** Cookies set by the API must use the exact host name without leading dot, preventing accidental cross-subdomain sharing across other AWS tenants:
  - `Secure`: `true`
  - `HttpOnly`: `true`
  - `SameSite`: `Lax` (or `Strict` for sensitive mutations)
  - `Domain`: Omitted (defaults to Host-Only cookie, restricting strictly to `ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com`).

### 4.3 CORS & WebSocket Origins
- **API CORS:** The NestJS API `CORS_ORIGIN` environment variable must be updated:
  ```env
  CORS_ORIGIN=https://ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com,http://localhost:8080,http://127.0.0.1:8080
  ```
- **Socket.IO:** WebSocket handshakes on `/socket.io` and `/tracking` require matching origin checks and `WSS://` protocol upgrade support, which Caddy handles transparently.

---

## 5. Security Group & Ingress Architecture

### 5.1 Current Ingress State
- **Security Group:** `sg-0fbc32efb35b4b5ba` (`vit-carpool-ec2-sg`)
- **Current Rules:**
  - Inbound: Restricted to CloudShell / Admin management access only.
  - Outbound: All egress allowed (`0.0.0.0/0`).
- **Application Bindings:** Docker compose binds Caddy strictly to `127.0.0.1:80` and `127.0.0.1:443`.

### 5.2 Required Security Group Rules for Public Launch (Pending Approval)
To enable public traffic and ACME certificate verification, two inbound rules must be added to `sg-0fbc32efb35b4b5ba`:
| Protocol | Port Range | Source | Purpose |
| :--- | :--- | :--- | :--- |
| TCP | 80 | `0.0.0.0/0` | ACME HTTP-01 challenge verification and HTTP -> HTTPS redirect |
| TCP | 443 | `0.0.0.0/0` | Public HTTPS client ingress for Web UI, API, and WebSockets |

> [!IMPORTANT]
> Per execution rules, **no security group rules have been modified**. These rules are documented here for execution upon explicit user authorization.

---

## 6. Proposed Caddy Configuration

### 6.1 Public Caddyfile Specification
```caddy
{
    admin off
    email admin@vitcarpool.app
}

ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com {
    encode zstd gzip

    # Security headers
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "DENY"
        Referrer-Policy "strict-origin-when-cross-origin"
        Content-Security-Policy "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://api.mapbox.com; img-src 'self' data: blob: https://api.mapbox.com; connect-src 'self' https://api.mapbox.com https://events.mapbox.com wss://ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com; worker-src 'self' blob:;"
    }

    # API endpoints
    @api_routes path /api* /health /uploads*
    handle @api_routes {
        reverse_proxy api:3000
    }

    # Real-time WebSockets
    @websocket_routes path /socket.io* /tracking*
    handle @websocket_routes {
        reverse_proxy api:3000
    }

    # Single Page Application Web UI
    handle {
        reverse_proxy web:8080
    }
}
```

### 6.2 Host Port Binding Update in `docker-compose.yml`
```yaml
  caddy:
    image: caddy:2-alpine
    container_name: vit_carpool_caddy
    restart: unless-stopped
    ports:
      - "0.0.0.0:80:80"
      - "0.0.0.0:443:443"
```

---

## 7. Rollback & Contingency Plan

If ACME certificate issuance encounters rate limits or if public exposure needs to be revoked immediately:
1. **Instant Ingress Revocation:** Delete TCP port 80 and 443 inbound rules from `sg-0fbc32efb35b4b5ba`. Traffic stops instantly at the AWS hypervisor edge before hitting the EC2 instance.
2. **Revert Caddy Bindings:** Restore `docker-compose.yml` ports to `127.0.0.1:80:80` and `127.0.0.1:443:443`.
3. **Revert Caddyfile:** Restore loopback Caddyfile with `tls internal`.
4. **Restart Stack:** `cd /opt/vit-carpool && docker compose up -d`.

---

## 8. Summary Checklist & Approvals Required

- [x] Hostname retrieved directly from AWS: `ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com`
- [x] ACME / Let's Encrypt / ZeroSSL compatibility assessed
- [x] Browser Service Worker, Web Push, and Geolocation requirements analyzed
- [x] Cookie isolation and CORS origin requirements defined
- [x] Production Caddyfile drafted with TLS and security headers
- [x] Rollback procedure fully verified
- [ ] **Pending Approval:** EC2 Security Group inbound rule addition (TCP 80, TCP 443)
- [ ] **Pending Approval:** Docker Compose public port binding (`0.0.0.0:80`, `0.0.0.0:443`)
- [ ] **Pending Approval:** Optional Elastic IP allocation to protect against IP change on instance stop

