# AWS Phase 3: Amazon RDS PostgreSQL + PostGIS Deployment Plan
**Project:** VIT Chennai Carpool  
**Target AWS Account:** `575936991768`  
**Target Region:** `ap-southeast-2` (Sydney)  
**Target VPC:** `vpc-064578b7e6efa8f6c` (`10.0.0.0/16`)  
**Target DB Subnet Group:** `vit-carpool-db-subnet-group` (`subnet-00fe0263fe91c219e` in `2a`, `subnet-04639509c4332d2e6` in `2b`)  
**Target Security Group:** `sg-090d2699bc8092a8d` (`vit-carpool-rds-sg`)  
**Target Engine:** Amazon RDS for PostgreSQL 16 with PostGIS 3.4  
**Document Status:** Architectural Specification & Planning Baseline (Zero AWS Resources Provisioned)

---

## 1. Executive Summary & Purpose

Phase 3 establishes the primary managed relational database layer for the VIT Chennai Carpool platform. The platform requires a high-performance PostgreSQL 16 database equipped with the **PostGIS spatial extension** (for geodesic distance calculations, route corridor matching, and pickup radius bounding boxes) and the `uuid-ossp` extension (for primary key generation).

This deployment plan defines the specifications, configuration parameters, connection pooling topology, backup routines, disaster recovery mechanics, and schema migration strategies for provisioning an Amazon RDS PostgreSQL instance within the Phase 1 air-gapped private database subnets.

### Strict Scope Boundaries (Phase 3 Planning Only)
- **Zero Resource Execution:** No RDS database instances, parameter groups, or database snapshots will be created or modified in this planning phase.
- **Phase 1 Invariants Preserved:** The private database subnets (`subnet-00fe0263fe91c219e` in `ap-southeast-2a`, `subnet-04639509c4332d2e6` in `ap-southeast-2b`), the DB subnet group (`vit-carpool-db-subnet-group`), and the security group (`sg-090d2699bc8092a8d`) will remain untouched.
- **Strictly Private:** The RDS instance will have `PubliclyAccessible: false`. It will have zero public IP addresses and zero external internet routes.
- **Zero Egress Security:** The RDS security group has zero egress rules. Client-server query traffic functions over stateful TCP connections initiated by the EC2 compute instance.
- **No Hardcoded Credentials:** Master database passwords and the complete `DATABASE_URL` will be securely generated and stored in AWS Systems Manager Parameter Store as `SecureString` types.

---

## 2. Database Engine & Extension Compatibility

### 2.1 PostgreSQL 16 Engine Selection
* **Engine:** `postgres`
* **Engine Version:** PostgreSQL 16 (specifically **`16.15`**, the latest available PostgreSQL 16 release in `ap-southeast-2`; live AWS query confirmed `16.3` is no longer available in the region, with `16.9` through `16.15` supported). The provisioning script dynamically discovers and validates the latest active 16.x release.
* **Prisma ORM Compatibility:** Prisma client `v5.22.0` (with `previewFeatures = ["postgresqlExtensions"]` and `binaryTargets = ["native", "linux-arm64-openssl-3.0.x", "debian-openssl-3.0.x"]`) officially supports PostgreSQL 16 with native JSONB, spatial geography types, and OpenSSL 3.0.x TLS.
* **Prisma Schema Configuration:** Verified in [`packages/db/prisma/schema.prisma`](file:///Users/rohan/Vit-Carpool/packages/db/prisma/schema.prisma):
  ```prisma
  datasource db {
    provider   = "postgresql"
    url        = env("DATABASE_URL")
    extensions = [postgis, uuidOssp(map: "uuid-ossp")]
  }
  ```

### 2.2 PostGIS 3.4 Spatial Extension
Amazon RDS for PostgreSQL includes the PostGIS extension in its standard engine distribution.
* **Supported Version:** PostGIS `3.4.x` (`3.4.2`) on PostgreSQL 16.
* **Spatial Capabilities Required by VIT Carpool:**
  1. `geography(Point, 4326)`: Storing vehicle coordinates, student pickup points, and VIT campus coordinates (`20261025170000_add_ride_spatial_coordinates`).
  2. `ST_DWithin`: High-speed bounding box filtering for nearby rides and driver pickup locations.
  3. `ST_Distance`: Geodesic distance calculation between commuters and travel paths.
  4. `geography(LineString, 4326)`: Storing polyline route corridors (`20261108130000_add_route_geometry_foundation`).
* **Extension Activation Procedure:**
  PostGIS must be activated upon database creation by the master user (`carpool_admin`):
  ```sql
  CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
  CREATE EXTENSION IF NOT EXISTS "postgis";
  ```
  Prisma migration `0_init_foundation` automatically executes these statements during initial migration.

### 2.3 Three-Tier Database Account Architecture: `carpool_admin` vs `carpool_migrator` vs `carpool_app`

To strictly adhere to defense-in-depth and database least-privilege principles, database access is partitioned into three distinct tiers:

```
┌─────────────────────────────────────────────────────────────────────────────────────────┐
│                          THREE-TIER DATABASE ACCESS ARCHITECTURE                        │
├──────────────────────────┬─────────────────────────────┬────────────────────────────────┤
│ 1. MASTER DBA            │ 2. SCHEMA MIGRATOR          │ 3. APPLICATION RUNTIME         │
│ Role: carpool_admin      │ Role: carpool_migrator      │ Role: carpool_app              │
├──────────────────────────┼─────────────────────────────┼────────────────────────────────┤
│ - Provisioned by AWS RDS │ - Provisioned via SQL       │ - Provisioned via SQL          │
│ - RDS Master User        │ - Used by Prisma Migrate    │ - Used by NestJS API Runtime   │
│ - DBA / Extension setup  │ - Full DDL on schema public │ - DML ONLY (SELECT/INSERT/etc) │
│ - Never in app/migration │ - CREATE tables, enums, etc.│ - NO CREATE PRIVILEGES         │
│ - Stored in SSM (Admin)  │ - Injected into CI/CD / SSM │ - Injected into API container  │
└──────────────────────────┴─────────────────────────────┴────────────────────────────────┘
```

#### SQL Role Provisioning & Scoping:
Upon database availability, the master user executes [`scripts/sql/init-rds-roles.sql`](file:///Users/rohan/Vit-Carpool/scripts/sql/init-rds-roles.sql):
```sql
-- 1. Enable Required Extensions as Master DBA
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "postgis";

-- 2. Create carpool_migrator (Dedicated for Prisma migrations & DDL)
CREATE USER carpool_migrator WITH ENCRYPTED PASSWORD 'MIGRATOR_PASSWORD';

-- 3. Create carpool_app (Dedicated for NestJS runtime queries & DML only)
CREATE USER carpool_app WITH ENCRYPTED PASSWORD 'APP_PASSWORD';

-- 4. Database-level connection rights
GRANT CONNECT ON DATABASE vit_carpool TO carpool_migrator;
GRANT CONNECT ON DATABASE vit_carpool TO carpool_app;

-- 5. Schema permissions:
-- carpool_migrator needs CREATE on public to create tables, enums, indexes, and _prisma_migrations
GRANT USAGE, CREATE ON SCHEMA public TO carpool_migrator;

-- carpool_app receives USAGE only (NO CREATE PRIVILEGES!)
GRANT USAGE ON SCHEMA public TO carpool_app;
REVOKE CREATE ON SCHEMA public FROM carpool_app;

-- 6. Grants on existing tables, sequences, routines
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO carpool_migrator;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO carpool_migrator;
GRANT ALL PRIVILEGES ON ALL ROUTINES IN SCHEMA public TO carpool_migrator;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO carpool_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO carpool_app;

-- 7. Alter default privileges for future objects:
-- When carpool_admin creates objects:
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON TABLES TO carpool_migrator;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON SEQUENCES TO carpool_migrator;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO carpool_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO carpool_app;

-- When carpool_migrator runs migrations (creating tables/sequences):
ALTER DEFAULT PRIVILEGES FOR ROLE carpool_migrator IN SCHEMA public 
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO carpool_app;
ALTER DEFAULT PRIVILEGES FOR ROLE carpool_migrator IN SCHEMA public 
    GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO carpool_app;

-- 8. Explicitly revoke administrative and dangerous privileges
ALTER USER carpool_migrator NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;
ALTER USER carpool_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;

REVOKE ALL PRIVILEGES ON DATABASE template1 FROM carpool_migrator;
REVOKE ALL PRIVILEGES ON DATABASE template1 FROM carpool_app;
```

#### Independent Credential Management:
* **Master Credentials:** Stored at `/vit-carpool/production/DB_MASTER_USER` and `/vit-carpool/production/DB_MASTER_PASSWORD`. Kept strictly in SSM Parameter Store for DBA tasks; **never** exposed to EC2 containers.
* **Migrator Credentials:** Stored at `/vit-carpool/production/DB_MIGRATOR_USER`, `/vit-carpool/production/DB_MIGRATOR_PASSWORD`, and `/vit-carpool/production/MIGRATION_DATABASE_URL`. Injected exclusively into migration deployment jobs.
* **Application Credentials:** Stored at `/vit-carpool/production/DB_APP_USER`, `/vit-carpool/production/DB_APP_PASSWORD`, and `/vit-carpool/production/DATABASE_URL`. The NestJS API container loads only `DATABASE_URL`.

---

### 2.4 Database TLS & CA Certificate Verification
* **TLS Enforcement:** Unencrypted plaintext database traffic is strictly forbidden. The connection string enforces `sslmode=verify-full`.
* **Official AWS RDS CA Certificate Bundle:**
  - AWS RDS Sydney instances default to the `rds-ca-rsa2048-g1` certificate authority.
  - The official AWS global trust store bundle (`https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem`) contains all active AWS RDS root and intermediate certificates.
  - The CA bundle is downloaded during EC2 host bootstrap to `/etc/ssl/certs/global-bundle.pem` and mounted into the Docker container, or baked directly into the base container image.
* **Prisma Compatibility Verification:**
  - Prisma Client `^5.22.0` parses the `sslmode` and `sslrootcert` parameters directly in the database URL.
  - Connection URL format:
    ```
    postgresql://carpool_app:<app_password>@<rds_endpoint>:5432/vit_carpool?schema=public&sslmode=verify-full&sslrootcert=/etc/ssl/certs/global-bundle.pem&connection_limit=20&pool_timeout=10
    ```
  - Under `sslmode=verify-full`, Prisma verifies:
    1. The connection is encrypted via TLS.
    2. The RDS certificate is signed by a trusted AWS CA in `global-bundle.pem`.
    3. The RDS certificate Subject Alternative Name (SAN) matches the exact endpoint hostname (`vit-carpool-prod-db.xxxxxxxx.ap-southeast-2.rds.amazonaws.com`), preventing Man-in-the-Middle (MITM) spoofing.

---

## 3. RDS Instance Sizing & Architecture Analysis

### 3.1 Instance Family: AWS Graviton2 (`db.t4g` Series)
In alignment with the compute layer, the database utilizes AWS Graviton2 64-bit Arm processors (`db.t4g`), providing ~20% lower hourly costs and superior memory latency compared to legacy x86 `db.t3` instances.

### 3.2 Sizing Evaluation: `db.t4g.micro` vs `db.t4g.small`

```
   ┌────────────────────────────────────────────────────────────────────────┐
   │                     RDS Memory Allocation Model                        │
   ├────────────────────────────────────────────────────────────────────────┤
   │ PostgreSQL Kernel & OS Overhead:                 ~200 MB               │
   │ Shared Buffers (25% of RAM):                      ~250 MB – 500 MB     │
   │ Work Mem & Maintenance Work Mem:                 ~100 MB – 200 MB      │
   │ PostGIS Spatial Index Caching (GIST/SP-GIST):    ~150 MB – 300 MB      │
   │ Connection Buffer (20 active connections @ 5MB): ~100 MB               │
   ├────────────────────────────────────────────────────────────────────────┤
   │ Total Baseline Memory Requirement:               ~800 MB – 1,300 MB    │
   └────────────────────────────────────────────────────────────────────────┘
```

#### Sizing Evaluation Matrix

| Technical Metric | `db.t4g.micro` (Staging / Low Budget) | `db.t4g.small` (Recommended Production) | Architectural Impact |
| :--- | :--- | :--- | :--- |
| **vCPU** | 2 vCPU (Burstable) | 2 vCPU (Burstable) | Equivalent query CPU burst capacity |
| **RAM** | **1.0 GB** | **2.0 GB** | **2x physical memory** |
| **`max_connections`** | ~112 connections | ~225 connections | Connection capacity buffer |
| **Shared Buffers** | ~256 MB | ~512 MB | Cache hit ratio for spatial queries |
| **PostGIS Memory Safety**| **TIGHT.** Spatial operations (e.g. `ST_DWithin` across 1,000 rides) can exhaust memory if combined with complex Prisma joins. | **STABLE.** 2 GB RAM comfortably accommodates PostGIS GiST index traversal and connection pools. | Prevents RDS swap paging and latency spikes |
| **Single-AZ Base Cost** | **\$12.41 / mo** (₹1,049) | **\$24.82 / mo** (₹2,097) | Incremental cost is \$12.41/mo (~₹1,049) |
| **Recommendation** | Acceptable for closed beta (<50 daily rides) | **RECOMMENDED FOR PRODUCTION LAUNCH** | Reliable database performance |

### 3.3 Storage Configuration
* **Storage Type:** General Purpose SSD (`gp3`).
* **Allocated Storage:** **30 GB** (Baseline 3,000 IOPS and 125 MB/s throughput included at zero extra charge).
* **Storage Autoscaling:** Enabled with a threshold ceiling of **100 GB** (prevents database outages due to disk exhaustion while capping financial risk).
* **Storage Encryption:** **Mandatory.** Encrypted at rest using default AWS KMS key for RDS (`aws/rds`).

---

## 4. Networking, Availability & Security Group Architecture

### 4.1 AZ Placement Strategy (EC2 & RDS Co-Location)
* **Single-AZ Deployment:** To avoid unnecessary multi-AZ standby costs, the database will launch as a Single-AZ instance in **`ap-southeast-2a`**.
* **Zero Cross-AZ Latency & Data Transfer Fee:** Because the EC2 instance resides in `ap-southeast-2a` (`subnet-08a7e60d40dd0764a`) and the primary RDS instance will reside in `ap-southeast-2a` (`subnet-00fe0263fe91c219e`), all database queries traverse the AWS internal network **within the same physical Availability Zone**.
  - Cross-AZ Data Transfer Fee: **\$0.00 / GB** (Zero cost).
  - Query Latency: **< 1.0 ms**.

### 4.2 Security Group Stateful Isolation Analysis (`vit-carpool-rds-sg`)
The existing security group `sg-090d2699bc8092a8d` is configured with:
* **Ingress Rule:** TCP Port `5432` from source security group `sg-0fbc32efb35b4b5ba` (`vit-carpool-ec2-sg`) ONLY.
* **Egress Rules:** **ZERO egress rules (outbound 0.0.0.0/0 revoked).**

```mermaid
sequenceDiagram
    participant EC2 as EC2 Instance (vit-carpool-ec2-sg)
    participant SG as AWS Stateful Security Group (vit-carpool-rds-sg)
    participant RDS as PostgreSQL 16 Engine
    participant Internet as Public Internet (0.0.0.0/0)

    Note over EC2,RDS: Query Flow (Fully Operational)
    EC2->>SG: Inbound TCP SYN (Port 5432)
    SG->>RDS: Evaluates Ingress: MATCHES vit-carpool-ec2-sg -> ALLOW
    RDS-->>SG: Outbound TCP ACK & Query Result
    SG-->>EC2: STATEFUL FIREWALL TRACKS SESSION -> RESPONSE ALLOWED

    Note over RDS,Internet: Rogue Exfiltration Attempt (Completely Blocked)
    RDS-xSG: Rogue outbound connection attempt (e.g. Reverse shell to 203.0.113.5:4444)
    SG-xInternet: Zero Egress Rules -> PACKET DROPPED IMMEDIATELY
```

#### Why Zero Egress is 100% Compatible with RDS:
1. **Stateful Connection Tracking:** AWS Security Groups are stateful. When the EC2 instance establishes an inbound connection on port 5432, response packets are automatically permitted back to EC2 regardless of egress rules.
2. **AWS Managed Operations Bypass Security Groups:** Automated backups to S3, transaction log archiving (WAL replication to S3), and host health checks operate through the **AWS RDS control-plane hypervisor network**, not through the VPC customer network interface.
3. **Exfiltration Prevention:** Having zero egress rules ensures that a compromised database engine or malicious SQL injection function cannot initiate outbound HTTP, DNS, or TCP connections to the internet or external hosts.

---

## 5. Connection Pooling & Resource Constraints

### 5.1 Connection Limits on `db.t4g.small`
The default formula for PostgreSQL on RDS is:
$$\text{max\_connections} = \text{LEAST}\left(\frac{\text{DBInstanceClassMemory}}{9531392}, 5000\right)$$
For `db.t4g.small` (2,048 MB RAM):
$$\text{max\_connections} = \frac{2,147,483,648}{9,531,392} \approx \mathbf{225\text{ connections}}$$

### 5.2 Application Connection Pool Configuration
The NestJS API communicates with RDS via Prisma Client. In a monolithic single-instance deployment, unmanaged connection creation can exhaust database memory.
* **Prisma Pool Configuration (Least Privilege & Enforced TLS):**
  Set `connection_limit=20` and `pool_timeout=10` in the `DATABASE_URL` using the dedicated `carpool_app` user:
  ```
  postgresql://carpool_app:<app_password>@<rds-endpoint>:5432/vit_carpool?schema=public&sslmode=verify-full&sslrootcert=/etc/ssl/certs/global-bundle.pem&connection_limit=20&pool_timeout=10
  ```
* **Connection Headroom:**
  - Application Container (`vit_carpool_api` via `carpool_app`): **20 connections**
  - Migration / CLI Runner (`prisma migrate` via `carpool_app`): **2 connections**
  - Admin / Monitoring Sessions (`carpool_admin`): **5 connections**
  - Unused Connection Buffer: **~198 connections (88% safety buffer)**

---

## 6. Secrets Management & SSM Parameter Store Integration

### 6.1 Database Credential Parameters
To eliminate hardcoded passwords, database credentials will be stored encrypted in AWS SSM Parameter Store across the three tiers:

| Parameter Name | Type | Value / Description | Purpose |
| :--- | :---: | :--- | :--- |
| `/vit-carpool/production/DB_MASTER_USER` | `String` | `carpool_admin` | RDS Master DBA Account |
| `/vit-carpool/production/DB_MASTER_PASSWORD` | `SecureString` | 32-character high-entropy alphanumeric string | Master Account Password |
| `/vit-carpool/production/DB_MIGRATOR_USER` | `String` | `carpool_migrator` | Prisma Migrations Runner Account |
| `/vit-carpool/production/DB_MIGRATOR_PASSWORD` | `SecureString` | Independent 32-character alphanumeric string | Migrator Account Password |
| `/vit-carpool/production/MIGRATION_DATABASE_URL` | `SecureString` | Connection string using `carpool_migrator` & TLS | `prisma migrate deploy` |
| `/vit-carpool/production/DB_APP_USER` | `String` | `carpool_app` | NestJS Runtime Application Account |
| `/vit-carpool/production/DB_APP_PASSWORD` | `SecureString` | Independent 32-character alphanumeric string | Application Account Password |
| `/vit-carpool/production/DATABASE_URL` | `SecureString` | Connection string using `carpool_app` (DML only, NO CREATE) & TLS | NestJS API Runtime Container |
| `/vit-carpool/production/DB_NAME` | `String` | `vit_carpool` | Production Database Name |

### 6.2 Password Generation Guard
Passwords avoid characters like `@`, `/`, `?`, or `#` that alter URL parsing in Prisma connection strings:
```bash
DB_PASSWORD=$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 24)
```

---

## 7. Migration, Rollback & Disaster Recovery Strategy

### 7.1 Prisma Migration Pipeline
Database schema changes are executed strictly via Prisma Migrate using the application user:
```bash
pnpm --filter @vit-carpool/db prisma migrate deploy
```
* **No `prisma db push` in Production:** `db push` does not generate reproducible migration records and can silently drop columns.
* **Migration Order:** Migrations run as an isolated pre-startup step or container entrypoint task before launching web traffic.

### 7.2 Pre-Migration Snapshot Verification Gate
Before executing any migration in production, an automated snapshot must be created and verified:
```bash
SNAPSHOT_ID="vit-carpool-pre-mig-$(date +%Y%m%d%H%M%S)"
aws rds create-db-snapshot \
  --db-instance-identifier "vit-carpool-prod-db" \
  --db-snapshot-identifier "${SNAPSHOT_ID}" \
  --tags Key=Project,Value=vit-carpool Key=Type,Value=pre-migration

aws rds wait db-snapshot-completed --db-snapshot-identifier "${SNAPSHOT_ID}"
```

### 7.3 Point-in-Time Recovery (PITR) & Restore Procedure
* **Automated Backup Retention:** **1 day** for staging under AWS Free Plan account limits (1-day automated snapshot with continuous 5-minute PITR window; production target is 7–14 days upon standard account plan upgrade).
* **Backup Window:** Daily at `18:00–19:00 UTC` (`23:30–00:30 IST`), off-peak campus traffic.
* **Maintenance Window:** Weekly on Sunday at `19:30–20:30 UTC` (`Monday 01:00–02:00 IST`).
* **Recovery Time Objective (RTO) Reality:**
  - The **15 to 35 minutes RTO is an estimate based on typical EBS block hydration**, **NOT a contractual SLA or guarantee**. Actual recovery duration varies depending on AWS regional volume hydration rates, active database transaction log volume, and database size.
* **Step-by-Step Point-in-Time Restore & Endpoint-Update Procedure:**
  In the event of database corruption or catastrophe:
  1. **Initiate Point-in-Time Restore:**
     ```bash
     RESTORE_TIMESTAMP="2026-11-10T12:00:00.000Z" # Target restore point
     aws rds restore-db-instance-to-point-in-time \
       --source-db-instance-identifier "vit-carpool-prod-db" \
       --target-db-instance-identifier "vit-carpool-prod-db-restored" \
       --restore-time "${RESTORE_TIMESTAMP}" \
       --db-subnet-group-name "vit-carpool-db-subnet-group" \
       --vpc-security-group-ids "sg-090d2699bc8092a8d" \
       --no-publicly-accessible \
       --deletion-protection \
       --tags Key=Project,Value=vit-carpool Key=Environment,Value=production Key=Type,Value=restored-db
     ```
  2. **Wait for Instance Availability:**
     ```bash
     aws rds wait db-instance-available --db-instance-identifier "vit-carpool-prod-db-restored"
     ```
  3. **Retrieve New Database Private Endpoint:**
     ```bash
     NEW_ENDPOINT=$(aws rds describe-db-instances \
       --db-instance-identifier "vit-carpool-prod-db-restored" \
       --query "DBInstances[0].Endpoint.Address" --output text)
     ```
  4. **Update Parameter Store Connection String:**
     Reassemble `DATABASE_URL` with the new endpoint address and update SSM:
     ```bash
     NEW_DATABASE_URL="postgresql://carpool_app:${DB_APP_PASSWORD}@${NEW_ENDPOINT}:5432/vit_carpool?schema=public&sslmode=verify-full&sslrootcert=/etc/ssl/certs/global-bundle.pem&connection_limit=20&pool_timeout=10"
     aws ssm put-parameter \
       --name "/vit-carpool/production/DATABASE_URL" \
       --type "SecureString" \
       --value "${NEW_DATABASE_URL}" \
       --overwrite
     ```
  5. **Restart Application Containers:**
     Restart the NestJS API container on EC2 to ingest the new `DATABASE_URL` without rebuilding the container:
     ```bash
     docker compose restart api
     ```
  6. **Validate Health:**
     Execute `curl -f http://127.0.0.1:3000/api/health` to confirm database connectivity, PostGIS spatial queries, and API response.
  7. **Decommission Damaged Instance:**
     Following verification, retain the original damaged instance for forensic audit, then decommission it after 48 hours.

---

## 8. Financial Model & Promotional Credit Burn

### 8.1 Monthly Database Cost Breakdown (Sydney ap-southeast-2)

AWS provides **free backup storage up to 100% of your total allocated database storage across active DB instances in the region**. Because 30 GB is allocated for `vit-carpool-prod-db`, up to 30 GB of snapshot storage is included at **$0.00**.

| Component | Cost Type | Unit Rate | Quantity | Monthly Base (USD) | Monthly Base (INR) | Monthly with 18% GST (INR) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **RDS Compute** | Confirmed Catalog | \$0.034 / hr | 730 hrs | \$24.820 | ₹2,097.29 | ₹2,474.80 |
| **Storage (`gp3`)** | Confirmed Catalog | \$0.115 / GB-mo | 30 GB | \$3.450 | ₹291.53 | ₹344.00 |
| **Automated Backups** | Free Allowance | Up to 100% allocated DB storage (30 GB) | ~15 GB | **\$0.000** | **₹0.00** | **₹0.00** |
| **Excess Backups** | Confirmed Catalog | \$0.095 / GB-mo | 0 GB | \$0.000 | ₹0.00 | ₹0.00 |
| **Data Transfer** | Free Internal | Same-AZ EC2-to-RDS internal queries | ~50 GB | \$0.000 | ₹0.00 | ₹0.00 |
| **TOTAL (Phase 3 RDS)**| — | — | — | **\$28.270** | **₹2,388.82** | **₹2,818.80 / month** |

### 8.2 Combined Full-Stack Monthly Budget (Phases 1 through 4)

Reconciled with [`docs/AWS_PHASE_2_COST_ESTIMATE.md`](file:///Users/rohan/Vit-Carpool/docs/AWS_PHASE_2_COST_ESTIMATE.md) (EC2 `t4g.medium` at confirmed catalog rate of **$0.0336 / hr** = $24.528/mo, IPv4 at $0.005/hr = $3.650/mo, 40GB gp3 at $0.096/GB-mo = $3.840/mo; Phase 2 Subtotal = $32.018/mo):

| Infrastructure Layer | Monthly Base (USD) | Monthly Base (INR) | Monthly with 18% GST (INR) | Cost Classification |
| :--- | :---: | :---: | :---: | :--- |
| **Phase 1: Networking & VPC** | \$0.00 | ₹0.00 | ₹0.00 | Confirmed Catalog ($0) |
| **Phase 2: EC2 Compute (`t4g.medium` + IPv4 + 40GB EBS)** | \$32.02 | ₹2,705.69 | ₹3,192.71 | Confirmed Catalog Rates ($0.0336/hr) |
| **Phase 3: RDS Database (`db.t4g.small` + 30GB gp3 + Free Backup)** | \$28.27 | ₹2,388.82 | ₹2,818.80 | Confirmed Catalog Rates ($0.0340/hr) |
| **Phase 4: S3 Asset Storage & Email OTPs (Estimated)** | \$1.45 | ₹122.53 | ₹144.58 | Variable Usage Estimate |
| **TOTAL AWS RECURRING CHARGES** | **\$61.74 / month** | **₹5,217.04** | **₹6,156.10 / month** | — |

### 8.3 AWS Promotional Credit Longevity vs Cash GST

> [!IMPORTANT]
> **AWS Promotional Credits do NOT cover taxes (Indian 18% GST).**
> Promotional credits (Activate, Educate, or Founders credit) apply **100% to eligible AWS service charges (before taxes)**. Indian 18% GST is invoiced separately by Amazon Internet Services Private Limited (AISPL) and must be paid in cash/credit card every month.

* **Credit Longevity Calculation ($100 Credit against Eligible Usage):**
  $$\text{Credit Longevity} = \frac{\$100.00}{\$61.74} = \mathbf{1.62\text{ months (approx. 49 days of AWS compute & DB charges)}}$$
* **Monthly Out-of-Pocket Cash Obligation (18% GST):**
  $$\text{Monthly GST} = \$61.74 \times 18\% = \mathbf{\$11.11\text{ / month (₹939.07 / month in cash/card)}}$$

---

## 9. Next Steps & Approval Gate

Execution of Phase 3 is **strictly paused**. Provisioning of the RDS database instance will not commence until:
1. `docs/AWS_PHASE_3_SECURITY_REVIEW.md` is reviewed.
2. `docs/AWS_PHASE_3_COST_ESTIMATE.md` is reviewed.
3. `docs/AWS_PHASE_3_READINESS_REPORT.md` is approved.
4. User issues explicit authorization for Phase 3 implementation.

