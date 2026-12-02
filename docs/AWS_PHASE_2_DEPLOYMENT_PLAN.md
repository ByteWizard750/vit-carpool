# AWS Phase 2: EC2 Compute Deployment Plan
**Project:** VIT Chennai Carpool  
**Target AWS Account:** `575936991768`  
**Target Region:** `ap-southeast-2` (Sydney)  
**Target VPC:** `vpc-064578b7e6efa8f6c` (`10.0.0.0/16`)  
**Target Subnet:** `subnet-08a7e60d40dd0764a` (`10.0.1.0/24`, `ap-southeast-2a`, Public)  
**Target Security Group:** `sg-0fbc32efb35b4b5ba` (`vit-carpool-ec2-sg`)  
**Target IAM Instance Profile:** `VITCarpoolEC2InstanceProfile` (Role: `VITCarpoolEC2RuntimeRole`)  
**Document Status:** Architectural Specification & Planning Baseline (Zero AWS Resources Provisioned)

---

## 1. Executive Summary & Purpose

Phase 2 establishes the monolithic containerized compute layer for the VIT Chennai Carpool platform. In Phase 1, the network foundation—including the isolated custom VPC, public subnet, private database subnets, Internet Gateway, air-gapped database routing, S3 Gateway Endpoint, and Cloudflare-restricted security groups—was fully provisioned and locked.

This document defines the deployment architecture for launching and bootstrapping a single, hardened Amazon EC2 instance running Docker and Docker Compose. The instance will host three co-located services:
1. **Edge Reverse Proxy & TLS Termination:** Caddy v2 (`caddy:2-alpine`)
2. **Frontend Static Web Server:** Unprivileged Nginx (`apps/web` compiled React Vite SPA)
3. **Backend Application Server:** Node.js 22 + NestJS + Prisma ORM + Socket.io (`apps/api`)

### Critical Scope Boundaries (Phase 2 Planning Only)
- **Zero Resource Execution:** No EC2 instances, EBS volumes, or secrets will be created in this phase.
- **Phase 1 Immutability:** Existing networking resources (`vpc-064578b7e6efa8f6c`, `subnet-08a7e60d40dd0764a`, `sg-0fbc32efb35b4b5ba`, S3 Gateway Endpoint) will remain untouched.
- **No SSH Port 22:** All administration, debugging, and terminal access will occur strictly via AWS Systems Manager (SSM) Session Manager over encrypted TLS tunnels.
- **Zero Hardcoded Secrets:** Production credentials, API keys, and JWT secrets are injected at instance launch from AWS SSM Parameter Store (`/vit-carpool/production/*`).
- **Domain Guard:** The domain `vitcarpool.app` is an unregistered illustrative placeholder. Production readiness and full HTTPS cannot be finalized until an authoritative domain or Cloudflare Tunnel is established.

---

## 2. Infrastructure Topology & Architecture

The compute instance operates within the Phase 1 public subnet in Availability Zone `ap-southeast-2a`. It communicates privately with Amazon S3 via the free VPC Gateway Endpoint and communicates privately with RDS PostgreSQL across internal VPC IP addresses on port 5432.

```mermaid
flowchart TD
    subgraph Internet["Public Internet & Edge"]
        Commuters["VIT Commuters (Browsers & PWA)"]
        CF["Cloudflare Edge Network (WAF, CDN, Full Strict SSL)"]
        GHCR["GitHub Container Registry (GHCR.io)"]
    end

    subgraph AWS["AWS Sydney (ap-southeast-2) — Account 575936991768"]
        IGW["Internet Gateway (igw-0d4f19a606e2da83f)"]
        SSM["AWS Systems Manager (Session Manager & Parameter Store)"]

        subgraph VPC["Custom VPC: vit-carpool-vpc (vpc-064578b7e6efa8f6c) — 10.0.0.0/16"]
            
            subgraph PublicSubnet["Public Subnet: vit-carpool-public-subnet-1a (subnet-08a7e60d40dd0764a) — 10.0.1.0/24"]
                subgraph EC2["EC2 Compute Instance (t4g.medium — ARM64 Graviton2)"]
                    IAM["Instance Profile: VITCarpoolEC2InstanceProfile"]
                    DockerDaemon["Docker Engine 26.x + Docker Compose v2"]
                    
                    subgraph BridgeNet["Docker Bridge Network (vit_carpool_network)"]
                        Caddy["Caddy v2 (vit_carpool_caddy)\nPorts: 80 & 443"]
                        NginxWeb["Nginx SPA (vit_carpool_web)\nPort: 8080 (Internal)"]
                        NestAPI["NestJS API (vit_carpool_api)\nPort: 3000 (Internal)"]
                    end
                end
            end

            subgraph PrivateDBSubnets["Private Database Subnets (Air-Gapped — No IGW Route)"]
                RDS["Amazon RDS PostgreSQL 16 (Phase 3 Placeholder)\nPort: 5432 (Internal 10.0.10.x)"]
            end

            S3_EP["S3 Gateway VPC Endpoint (vpce-00e4edb28db725cba)"]
        end

        S3["Amazon S3 Private Bucket (vit-carpool-prod-uploads-575936991768)"]
    end

    Commuters -->|HTTPS| CF
    CF -->|Allowed Cloudflare IPv4 Only\nPorts 80 & 443| IGW
    IGW -->|Ingress| Caddy
    
    Caddy -->|Proxy Static Requests /| NginxWeb
    Caddy -->|Proxy API & WS /api, /socket.io| NestAPI

    NestAPI -->|Port 5432 (VPC Private IP)| RDS
    NestAPI -->|S3 API Traffic (0 Cost)| S3_EP
    S3_EP -.-> S3

    EC2 -->|SSM Agent (Port 443 Egress)| SSM
    EC2 -->|Container Image Pulls| GHCR
```

---

## 3. EC2 Instance Sizing & Architecture Analysis

### 3.1 Instance Family & Compute Architecture: AWS Graviton2 (ARM64)
The deployment is designed for AWS Graviton2 (`t4g` family).

| Evaluation Criteria | Graviton2 `t4g` (ARM64) | Intel / AMD `t3` / `t3a` (x86_64) | Architectural Verdict |
| :--- | :--- | :--- | :--- |
| **Price / Performance** | ~20% lower cost, ~40% higher price-performance | Standard baseline | Graviton2 delivers significant cost savings |
| **Node.js 22 Runtime** | Native ARM64 V8 engine, JIT optimized | Native x86_64 | Fully supported with zero compatibility friction |
| **Prisma ORM Engines** | Official pre-compiled `linux-arm64-openssl-3.0.x` engine binaries | Official `debian-openssl-3.0.x` binaries | Validated in [`apps/api/Dockerfile`](file:///Users/rohan/Vit-Carpool/apps/api/Dockerfile) |
| **Caddy & Nginx** | Official multi-arch Docker images (`linux/arm64`) | Official images | Validated and natively supported |
| **SSM Agent & AL2023** | Pre-installed and optimized for Graviton | Supported | Seamless integration |

### 3.2 Sizing Comparison: `t4g.small` vs `t4g.medium`

```
   ┌────────────────────────────────────────────────────────────────────────┐
   │                     Memory Footprint Breakdown                         │
   ├────────────────────────────────────────────────────────────────────────┤
   │ OS + Kernel + SSM Agent + Docker Daemon:         ~450 MB               │
   │ Caddy v2 (TLS state, cache, proxy buffers):      ~80 MB                │
   │ Nginx SPA (static assets in memory):             ~40 MB                │
   │ NestJS API (Node.js runtime, Prisma, Socket.io): ~450–750 MB (spikes) │
   │ Linux Page Cache & OS Invariant Headroom:        ~500 MB               │
   ├────────────────────────────────────────────────────────────────────────┤
   │ Total Baseline Memory Requirement:               ~1.52 – 1.82 GB       │
   └────────────────────────────────────────────────────────────────────────┘
```

#### Sizing Evaluation Matrix

| Attribute | `t4g.small` | `t4g.medium` (Recommended) | Architectural Impact |
| :--- | :--- | :--- | :--- |
| **vCPU** | 2 vCPU (Burstable) | 2 vCPU (Burstable) | Identical compute burst capacity |
| **Memory** | **2.0 GB** | **4.0 GB** | **2x memory headroom** |
| **Baseline CPU / hr** | 20% (12 credits/hr) | 40% (24 credits/hr) | 2x credit accumulation rate |
| **Out-of-Memory (OOM) Risk** | **HIGH.** Spikes during database migrations, concurrent socket connections, or Node.js garbage collection can trigger the Linux kernel OOM killer against `vit_carpool_api`. | **VERY LOW.** 2.2 GB unallocated headroom safely absorbs traffic bursts, background cron jobs, and schema introspections. | Essential for campus production reliability |
| **Cost (Sydney ap-southeast-2)** | \$12.26 / month (₹1,036) | \$24.53 / month (₹2,073) | Incremental cost is \$12.27/mo (~₹1,037) |
| **Recommendation** | Acceptable for staging/QA with 2 GB zram/swap | **MANDATORY for Production Campus Launch** | Prevents unexpected downtime and restarts |

### 3.3 Operating System & AMI Selection
* **Recommended AMI:** **Amazon Linux 2023 (AL2023) Minimal / Standard ARM64** (`ami-xxxxxxxx` in `ap-southeast-2`).
  - Pre-installed with AWS CLI v2, AWS Systems Manager (SSM) Agent, and CloudWatch utilities.
  - Hardened by default with SELinux in enforcing/permissive mode and optimized Graviton kernel.
  - Fast cold-boot times (<25 seconds).
* **Storage Configuration:**
  - Volume Type: **40 GB `gp3` SSD**
  - Performance: 3,000 IOPS and 125 MB/s throughput baseline (included in base price without provisioned IOPS fees).
  - Encryption: Encrypted at rest using default AWS KMS EBS key (`aws/ebs`).
  - Capacity Allocation: 10 GB OS, 15 GB Docker image layers and build cache, 5 GB container logs, 10 GB persistent upload fallback headroom.

---

## 4. Security Architecture & Hardening

### 4.1 Zero SSH Access & SSM Session Manager
Port 22 is **strictly closed** in `vit-carpool-ec2-sg`. All host administration, debugging, and inspection will occur via AWS Systems Manager Session Manager:
- No SSH key pairs (`.pem` keys) are generated, stored, or distributed.
- Sessions are authenticated via AWS IAM credentials, audited in AWS CloudTrail, and encrypted with TLS 1.3 over outbound port 443 to the regional SSM endpoints.

### 4.2 Instance Metadata Service v2 (IMDSv2) Enforcement
To prevent Server-Side Request Forgery (SSRF) vulnerabilities from leaking instance IAM credentials:
- `HttpTokens`: `required` (IMDSv1 disabled).
- `HttpPutResponseHopLimit`: `1` (ensures metadata tokens cannot traverse Docker container network bridges to reach untrusted code).
- `HttpEndpoint`: `enabled`.

### 4.3 IAM Least Privilege: `VITCarpoolEC2RuntimeRole`
The instance will launch with `VITCarpoolEC2InstanceProfile`, which assumes `VITCarpoolEC2RuntimeRole`. The role has strictly scoped access:
1. **`AmazonSSMManagedInstanceCore`:** AWS managed policy for SSM Session Manager connectivity.
2. **SSM Parameter Store Read:** Restricted to `arn:aws:ssm:ap-southeast-2:575936991768:parameter/vit-carpool/production/*`.
3. **KMS Decryption:** Scoped strictly to `kms:ViaService = ssm.ap-southeast-2.amazonaws.com` under account `575936991768`.
4. **S3 Private Upload Access:** Restricted to listing and object read/write strictly under `avatars/*` and `vehicles/*` prefixes in `vit-carpool-prod-uploads-575936991768`.

### 4.4 Cloudflare Edge Allowlist Verification
The EC2 Security Group `sg-0fbc32efb35b4b5ba` enforces that only the 15 verified Cloudflare IPv4 CIDR blocks can establish connections on ports 80 and 443:
- Inbound connection attempts from external port scanners, bots, or direct IP attackers are dropped at the AWS hypervisor level before reaching the EC2 network interface.
- Caddy's `Caddyfile` reinforces this by stripping forged client headers and relying on `CF-Connecting-IP` forwarded by trusted Cloudflare proxies.

---

## 5. Docker & Application Networking Architecture

### 5.1 Service Composition & Ports

| Container Name | Service Image | Internal Port | Host Port | Ingress Source | Healthcheck Endpoint |
| :--- | :--- | :---: | :---: | :--- | :--- |
| **`vit_carpool_caddy`** | `caddy:2-alpine` | `80`, `443` | `80`, `443` | Cloudflare Edge IPs | Process health |
| **`vit_carpool_web`** | `ghcr.io/bytewizard750/vit-carpool-web:latest` | `8080` | None | Internal Bridge only (`caddy` proxy) | `http://localhost:8080/web-health` |
| **`vit_carpool_api`** | `ghcr.io/bytewizard750/vit-carpool-api:latest` | `3000` | None | Internal Bridge only (`caddy` proxy) | `http://localhost:3000/health` |

### 5.2 Network Isolation & Egress Routing
- All three containers attach to a custom Docker bridge network (`vit_carpool_network`).
- Neither the frontend SPA nor the backend API container publishes ports directly to host interfaces (`0.0.0.0`); only Caddy binds host ports `80` and `443`.
- Internal container communication occurs over Docker's embedded DNS using service names (`api:3000`, `web:8080`).

---

## 6. Container Deployment & Image Strategy (GHCR)

### 6.1 Multi-Architecture Build Pipeline
Container images must be built for `linux/arm64` using Docker Buildx in GitHub Actions:
```bash
docker buildx build \
  --platform linux/arm64,linux/amd64 \
  -t ghcr.io/bytewizard750/vit-carpool-api:latest \
  -t ghcr.io/bytewizard750/vit-carpool-api:${GITHUB_SHA::7} \
  --push -f apps/api/Dockerfile .
```

### 6.2 Authentication & Image Pull Strategy
* **Recommended Production Method:** Package visibility for `vit-carpool-web` and `vit-carpool-api` set to **Public** on GitHub Packages.
  - Allows `docker compose pull` on the EC2 instance without requiring persistent GitHub personal access tokens (PAT) or credentials stored on host disks.
* **Alternative (Private Packages):** A machine-user GitHub PAT with read-only `read:packages` scope stored in AWS SSM Parameter Store at `/vit-carpool/production/GHCR_PULL_TOKEN`. The bootstrap script authenticates via `echo "$GHCR_TOKEN" | docker login ghcr.io -u <user> --password-stdin` before pulling.

---

## 7. SSM Parameter Store Secrets Management

All production environment variables are stored encrypted in AWS Systems Manager Parameter Store under the root path `/vit-carpool/production/`:

### Required Production Parameters

| Parameter Name | Type | Description |
| :--- | :--- | :--- |
| `/vit-carpool/production/DATABASE_URL` | `SecureString` | PostgreSQL connection string targeting RDS private IP/DNS |
| `/vit-carpool/production/JWT_ACCESS_SECRET` | `SecureString` | Secret for signing user access JWTs |
| `/vit-carpool/production/JWT_REFRESH_SECRET` | `SecureString` | Secret for signing refresh tokens |
| `/vit-carpool/production/MAPBOX_ACCESS_TOKEN` | `SecureString` | Mapbox routing and geocoding API token |
| `/vit-carpool/production/AWS_S3_BUCKET` | `String` | `vit-carpool-prod-uploads-575936991768` |
| `/vit-carpool/production/AWS_REGION` | `String` | `ap-southeast-2` |
| `/vit-carpool/production/EMAIL_FROM` | `String` | `notifications@vitcarpool.app` (or verified domain) |
| `/vit-carpool/production/APP_DOMAIN` | `String` | Authoritative frontend domain name |
| `/vit-carpool/production/CORS_ORIGIN` | `String` | Allowed CORS origins (e.g. `https://vitcarpool.app`) |

### In-Memory Injection Pattern
At host startup, the EC2 user-data script fetches these parameters and populates `/opt/vit-carpool/.env.production` with strict POSIX permissions (`chmod 600`, owned by `root:root`). Docker Compose passes these securely into the `api` container.

---

## 8. Host Bootstrapping Workflow (`user-data.sh`)

When the EC2 instance launches, AWS cloud-init executes the bootstrap script:

```mermaid
sequenceDiagram
    participant AWS as AWS EC2 Cloud-Init
    participant SSM as SSM Parameter Store
    participant GHCR as GitHub Container Registry
    participant Docker as Docker Engine
    participant Caddy as Caddy Proxy
    participant App as NestJS API & Web SPA

    AWS->>AWS: 1. Update OS packages & install Docker + Compose
    AWS->>AWS: 2. Enforce IMDSv2 Hop Limit = 1
    AWS->>AWS: 3. Configure Docker log-rotation daemon.json
    AWS->>SSM: 4. Fetch production secrets (/vit-carpool/production/*)
    SSM-->>AWS: Decrypted environment variables
    AWS->>AWS: 5. Write /opt/vit-carpool/.env.production (chmod 600)
    AWS->>GHCR: 6. Pull container images (api, web, caddy)
    GHCR-->>AWS: Download ARM64 image layers
    AWS->>Docker: 7. docker compose -f docker-compose.prod.yml up -d
    Docker->>App: Start NestJS API & Nginx Web
    Docker->>Caddy: Start Caddy Reverse Proxy
    AWS->>App: 8. Execute curl http://localhost:3000/health
    App-->>AWS: HTTP 200 OK
    AWS->>AWS: 9. Signal successful cloud-init completion
```

---

## 9. Domain & SSL/TLS Protocol (Handling the Unowned Domain)

> [!CAUTION] **Domain Guard:**  
> The domain `vitcarpool.app` is treated strictly as an **unregistered illustrative placeholder**.  
> **Under no circumstances will automated DNS challenges or Let's Encrypt certificates be provisioned against an unowned domain.**

### Staged SSL / Domain Scenarios

```
Scenario 1: Cloudflare Tunnel (Recommended — No Domain DNS Port Opening)
┌──────────────┐          TLS 1.3 Tunnel           ┌────────────────────────────┐
│  Cloudflare  │ ◄──────────────────────────────►  │  cloudflared container     │
│ Edge Network │                                   │  (No open inbound ports)   │
└──────────────┘                                   └─────────────┬──────────────┘
                                                                 │ Internal HTTP
                                                                 ▼
                                                   ┌────────────────────────────┐
                                                   │ Caddy / Web / API stack    │
                                                   └────────────────────────────┘

Scenario 2: Owned Domain with Cloudflare Proxy (Full Strict TLS)
┌──────────────┐   HTTPS (Ports 80/443)   ┌─────────────────────────────────────┐
│  Cloudflare  │ ───────────────────────► │ Caddy Reverse Proxy                 │
│  Proxy (WAF) │                          │ (Origin Certificate / ACME HTTP-01) │
└──────────────┘                          └─────────────────────────────────────┘

Scenario 3: Pre-Domain Staging Validation (Direct Public IPv4)
┌──────────────┐   HTTP (Port 80) / IP    ┌─────────────────────────────────────┐
│ Developer /  │ ───────────────────────► │ Caddy (Self-signed or Direct IP)    │
│ Cloudflare IP│                          │ Restricted to allowed test IPs      │
└──────────────┘                          └─────────────────────────────────────┘
```

**Production Readiness Rule:** Production status CANNOT be declared until an authoritative domain is registered, DNS A records point to Cloudflare, and SSL/TLS is verified in `Full (Strict)` mode.

---

## 10. Operational Procedures: Monitoring, Rollback & Disaster Recovery

### 10.1 Logging & Observability
- **Container Log Limits:** Enforced via `json-file` driver in `docker-compose.prod.yml`:
  - `max-size: "20m"`, `max-file: "5"` (Caps total container log disk usage to 100 MB).
- **Health Checks:**
  - Web: `wget --spider http://localhost:8080/web-health` every 15s.
  - API: `node -e "fetch('http://localhost:3000/health')"` every 15s.
  - Caddy: Edge route `/health` proxies to API health endpoint.

### 10.2 Deployment Rollback Strategy
If a newly pulled container image fails health checks or introduces breaking bugs:
1. Re-tag the previous stable release commit SHA in GitHub Actions (e.g. `ghcr.io/bytewizard750/vit-carpool-api:v1.0.0`).
2. Run automated rollback via SSM Session Manager:
   ```bash
   cd /opt/vit-carpool
   export API_IMAGE=ghcr.io/bytewizard750/vit-carpool-api:v1.0.0
   docker compose -f docker-compose.prod.yml up -d --no-deps api
   ```
3. Docker Compose replaces the failing container with zero host reconfiguration.

### 10.3 Instance Recovery Procedure (Stateless Compute)
Because the EC2 instance is completely **stateless** (database state resides on RDS; user avatars reside on S3):
- If the EC2 instance terminates or suffers physical hardware degradation:
  1. A new instance can be launched from the audited provisioner script in under 3 minutes.
  2. Cloud-init automatically pulls the parameters, pulls the images, and resumes traffic.
  3. Update the Cloudflare DNS A record (or Tunnel origin) to the new public IPv4 address.
  4. Full recovery RTO: **< 5 minutes**.

---

## 11. Next Steps & Approval Gate

Execution of Phase 2 is **strictly paused**. Provisioning of the EC2 instance will not commence until:
1. `docs/AWS_PHASE_2_SECURITY_REVIEW.md` is reviewed.
2. `docs/AWS_PHASE_2_COST_ESTIMATE.md` is reviewed.
3. `docs/AWS_PHASE_2_READINESS_REPORT.md` is approved.
4. User issues explicit authorization for Phase 2 implementation.

