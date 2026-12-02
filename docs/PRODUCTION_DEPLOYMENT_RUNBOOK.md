# Production Deployment Runbook — VIT Carpool (Revised Second-Pass)

**Revision Date:** November 19, 2026  
**Auditor:** Antigravity Engineering (Independent Infrastructure & Deployment Review)  
**Target Infrastructure:** AWS EC2 `i-05f093ca0e4468d34` (`t4g.small`, ARM64) in `ap-southeast-2` (Sydney)  
**Target Database:** Amazon RDS PostgreSQL 16.15 + PostGIS (`vit-carpool-prod-db`)  
**Container Registry:** **GitHub Container Registry (`ghcr.io/bytewizard750/...`)**  
**Reverse Proxy & Edge:** Caddy v2 (Docker) -> CloudFront `https://d2yrkhtmwbyxt8.cloudfront.net` (Distribution: `E2Y4W8ZL50MVD3`)  
**Deployment Protocol:** ⚠️ **DOCUMENTATION & DRY-RUN RUNBOOK ONLY. DO NOT EXECUTE UNTIL EXPLICITLY APPROVED.**

---

## Corrections Made in this Second-Pass Review

| # | Item | First-Pass Issue | Second-Pass Correction & Verification Citation |
|---|---|---|---|
| **1** | **Container Image Registry** | Assumed Amazon ECR (`575936991768.dkr.ecr...`). | **Corrected to GitHub Container Registry (`ghcr.io`)**.<br>*Citation:* `docker-compose.prod.yml` lines 37 & 60 explicitly configure `ghcr.io/bytewizard750/vit-carpool-web:latest` and `ghcr.io/bytewizard750/vit-carpool-api:latest`. `.github/workflows/deploy.yml` lines 84–115 build and publish exclusively to `ghcr.io`. |
| **2** | **Production Env File** | Referenced `.env` on EC2 host. | **Corrected to `.env.production`**.<br>*Citation:* `docker-compose.prod.yml` line 66 specifies `env_file: - .env.production`. `scripts/deploy.sh` line 23 explicitly asserts `if [ ! -f ".env.production" ]; then exit 1; fi`. |
| **3** | **Zero-Downtime Claim** | Claimed zero-downtime rolling deployment. | **Corrected to Realistic Rolling Maintenance Window (~15–30s)**.<br>*Citation:* On a single-node Docker Compose host, running `docker compose up -d` recreates `vit_carpool_api`. While the new container passes healthchecks (`start_period: 20s`), Caddy briefly returns HTTP 502 for in-flight API requests. |
| **4** | **AWS SES Sender Identity** | Assumed custom domain `noreply@vitcarpool.app`. | **Corrected to Existing Single Sender `vitcarpool.app@gmail.com`**.<br>*Citation:* We currently have no custom domain DNS zone in AWS Route53. SES must use Email Address Identity verification for `vitcarpool.app@gmail.com`. Documented SES Sandbox restrictions for recipient emails. |
| **5** | **RDS Snapshot & Restoration** | Over-simplified restoration; omitted subnet groups, parameter groups, and security groups. | **Corrected with Complete Non-Destructive RDS Recovery Runbook**.<br>*Citation:* `docs/STAGE_6B_DISASTER_RECOVERY_PLAN.md` specifies VPC `vpc-0f72dd3780d3bb639`, Security Group `sg-090d2699bc8092a8d`, and Subnet Group `vit-carpool-db-subnet-group`. Restoration must preserve all three and update `DATABASE_URL` in `.env.production`. |
| **6** | **Prisma Migration Execution** | Referenced global `npx prisma migrate deploy`. | **Corrected to Containerized Path**.<br>*Citation:* `scripts/deploy.sh` lines 48–49 uses `docker compose -f docker-compose.prod.yml run --rm --no-deps api ./packages/db/node_modules/.bin/prisma migrate deploy --schema=packages/db/prisma/schema.prisma`. |

---

## Production Data Preservation Mandate

To prevent any possibility of catastrophic data loss, all deployment activities must strictly adhere to the following non-negotiable data safety rules:
1. **NO DATABASE RESET:** The command `prisma migrate reset` is **STRICTLY PROHIBITED** in all production runbooks and environments.
2. **ZERO RECORD DELETION:** No production user profiles, vehicles, published rides, active bookings, chat messages, driver ratings, reports, or moderation notes may be deleted, truncated, or overwritten.
3. **AUDIT LOG IMMUTABILITY:** The contents of `audit_logs` must remain permanent and unaltered.
4. **MIGRATION CHECKSUM PRESERVATION:** Never edit or alter any migration file that has already been applied to production (migrations 0 through 17). Doing so invalidates the SHA256 checksum in `_prisma_migrations` and causes Prisma deployments to fail.
5. **ADDITIVE SCHEMA EXPANSION ONLY:** All new migrations (18 through 24) must use additive DDL (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, non-destructive check constraints).

---

## Stage 1: Prerequisites & Approvals Verification

### 1.1 Operating Hours Check
Verify that the current local time in India is between **06:00 AM IST and 10:00 PM IST**.
* *Reason:* The AWS Lambda orchestrator (`vit-carpool-scheduler`) automatically shuts down EC2 and RDS instances daily between 10:00 PM and 06:00 AM IST (`cron(0 22 * * ? *)` in `Asia/Kolkata`). Any deployment attempted outside this window will fail.

### 1.2 Verify Instance Operational States
Execute read-only status checks via AWS CLI:
```bash
# 1. Verify EC2 host is running
aws ec2 describe-instances \
  --instance-ids i-05f093ca0e4468d34 \
  --region ap-southeast-2 \
  --query "Reservations[0].Instances[0].State.Name" \
  --output text
# Expected: "running"

# 2. Verify RDS database is available
aws rds describe-db-instances \
  --db-instance-identifier vit-carpool-prod-db \
  --region ap-southeast-2 \
  --query "DBInstances[0].DBInstanceStatus" \
  --output text
# Expected: "available"
```

---

## Stage 2: Production Database Snapshot Verification

Before executing any migrations or pulling new containers, create an immutable manual snapshot of the production RDS instance:

```bash
SNAPSHOT_ID="vit-carpool-pre-deploy-$(date +%Y%m%d%H%M)"

echo "Creating manual RDS snapshot: $SNAPSHOT_ID"
aws rds create-db-snapshot \
  --db-instance-identifier vit-carpool-prod-db \
  --db-snapshot-identifier "$SNAPSHOT_ID" \
  --region ap-southeast-2

echo "Waiting for snapshot to become available (Status: available)..."
aws rds wait db-snapshot-available \
  --db-snapshot-identifier "$SNAPSHOT_ID" \
  --region ap-southeast-2

# Confirm snapshot attributes
aws rds describe-db-snapshots \
  --db-snapshot-identifier "$SNAPSHOT_ID" \
  --region ap-southeast-2 \
  --query "DBSnapshots[0].[DBSnapshotIdentifier,Status,AllocatedStorage,EngineVersion]" \
  --output table
```
*Record this `SNAPSHOT_ID` for emergency recovery before proceeding.*

---

## Stage 3: Build & Publish ARM64 Images to GHCR

Build production images targeting the `linux/arm64` architecture (matching AWS Graviton2 `t4g.small`):

```bash
# Set repository environment variables
GITHUB_USER="bytewizard750"
REPO_NAME="vit-carpool"
REGISTRY="ghcr.io/${GITHUB_USER}"
RELEASE_SHA=$(git rev-parse --short HEAD)

# 1. Log in to GitHub Container Registry using a GitHub Personal Access Token (PAT) with write:packages
echo "${CR_PAT}" | docker login ghcr.io -u "${GITHUB_USER}" --password-stdin

# 2. Build & Push API Image (linux/arm64)
docker buildx build \
  --platform linux/arm64 \
  -t "${REGISTRY}/vit-carpool-api:latest" \
  -t "${REGISTRY}/vit-carpool-api:${RELEASE_SHA}" \
  -f apps/api/Dockerfile \
  --push .

# 3. Build & Push Web Image (linux/arm64)
docker buildx build \
  --platform linux/arm64 \
  -t "${REGISTRY}/vit-carpool-web:latest" \
  -t "${REGISTRY}/vit-carpool-web:${RELEASE_SHA}" \
  -f apps/web/Dockerfile \
  --push .

echo "✅ Images successfully built and published to GHCR with tag: ${RELEASE_SHA}"
```

---

## Stage 4: Production Environment Configuration on EC2

Connect to EC2 (`i-05f093ca0e4468d34`) via AWS SSM Session Manager:
```bash
aws ssm start-session --target i-05f093ca0e4468d34 --region ap-southeast-2
```

On the EC2 host, verify `/opt/vit-carpool/.env.production`:

```bash
cd /opt/vit-carpool

# Check that .env.production contains proper production settings:
# 1. NODE_ENV must be production
# 2. JWT_TEST_MODE must be false
# 3. CORS_ORIGIN must include CloudFront domain
# 4. SMTP configuration must point to AWS SES in ap-southeast-2:
#    SMTP_HOST="email-smtp.ap-southeast-2.amazonaws.com"
#    SMTP_PORT="587"
#    SMTP_SECURE="false"
#    SMTP_USER="<SES_SMTP_USERNAME>"
#    SMTP_PASS="<SES_SMTP_PASSWORD>"
#    SMTP_FROM="VIT Carpool <vitcarpool.app@gmail.com>"
```

---

## Stage 5: Database Migration Execution on EC2

Execute the 7 pending migrations against the live database using the containerized Prisma engine:

```bash
cd /opt/vit-carpool

# 1. Authenticate Docker with GHCR on EC2
echo "${CR_PAT}" | docker login ghcr.io -u "bytewizard750" --password-stdin

# 2. Pull the latest API container containing migration definitions
docker compose -f docker-compose.prod.yml pull api

# 3. Save current running container image IDs for rollback capability
PREV_API_IMAGE=$(docker inspect --format='{{.Image}}' vit_carpool_api 2>/dev/null || echo "none")
PREV_WEB_IMAGE=$(docker inspect --format='{{.Image}}' vit_carpool_web 2>/dev/null || echo "none")
echo "${PREV_API_IMAGE}" > .prev_api_image
echo "${PREV_WEB_IMAGE}" > .prev_web_image

# 4. Check migration status before deploying
docker compose -f docker-compose.prod.yml run --rm --no-deps api \
  ./packages/db/node_modules/.bin/prisma migrate status --schema=packages/db/prisma/schema.prisma

# 5. Apply migrations non-destructively
docker compose -f docker-compose.prod.yml run --rm --no-deps api \
  ./packages/db/node_modules/.bin/prisma migrate deploy --schema=packages/db/prisma/schema.prisma

# 6. Verify all 24 migrations applied cleanly
docker compose -f docker-compose.prod.yml run --rm --no-deps api \
  ./packages/db/node_modules/.bin/prisma migrate status --schema=packages/db/prisma/schema.prisma
# Expected output: "Database schema is up to date! 24 migrations found in prisma/migrations"
```

---

## Stage 6: Service Restart & Container Deployment

Deploy the updated containers. Expect a **15–30 second rolling restart window**:

```bash
cd /opt/vit-carpool

# 1. Pull the updated web container
docker compose -f docker-compose.prod.yml pull web

# 2. Re-create and restart containers with updated images
docker compose -f docker-compose.prod.yml up -d --remove-orphans

# 3. Monitor container startup and health checks
TIMEOUT=60
ELAPSED=0
HEALTHY=false

while [ $ELAPSED -lt $TIMEOUT ]; do
  API_STATUS=$(docker inspect --format='{{.State.Health.Status}}' vit_carpool_api 2>/dev/null || echo "starting")
  WEB_STATUS=$(docker inspect --format='{{.State.Health.Status}}' vit_carpool_web 2>/dev/null || echo "starting")
  CADDY_STATUS=$(docker inspect --format='{{.State.Status}}' vit_carpool_caddy 2>/dev/null || echo "starting")

  if [ "$API_STATUS" = "healthy" ] && [ "$WEB_STATUS" = "healthy" ] && [ "$CADDY_STATUS" = "running" ]; then
    HEALTHY=true
    break
  fi

  echo "    Waiting for services (api: ${API_STATUS}, web: ${WEB_STATUS}, caddy: ${CADDY_STATUS}) ... ${ELAPSED}s"
  sleep 5
  ELAPSED=$((ELAPSED + 5))
done

if [ "$HEALTHY" = true ]; then
  echo "✅ All containers healthy and serving production traffic!"
else
  echo "❌ Containers failed health checks! Triggering application rollback..."
  ./scripts/rollback.sh
  exit 1
fi
```

---

## Stage 7: CloudFront Cache Invalidation

Invalidate the CloudFront CDN edge cache to ensure users load the latest static React bundle:

```bash
DISTRIBUTION_ID="E2Y4W8ZL50MVD3"

echo "Invalidating CloudFront cache for /*"
aws cloudfront create-invalidation \
  --distribution-id "$DISTRIBUTION_ID" \
  --paths "/*" \
  --region ap-southeast-2

echo "✅ Invalidation request dispatched to CloudFront edge nodes."
```

---

## Stage 8: Post-Deployment Smoke Verification

Run automated external verification against CloudFront:

```bash
CF_DOMAIN="https://d2yrkhtmwbyxt8.cloudfront.net"

# 1. API Health Check
curl -s -o /dev/null -w "Healthcheck HTTP Code: %{http_code}\n" "${CF_DOMAIN}/health"
# Expected: 200

# 2. Web Static Delivery
curl -s -I "${CF_DOMAIN}/" | grep -i "HTTP"
# Expected: HTTP/2 200

# 3. Security Headers (Helmet verification)
curl -s -I "${CF_DOMAIN}/health" | grep -E "x-content-type-options|x-frame-options|strict-transport-security"

# 4. Verify dev-login is strictly blocked in production
curl -s -o /dev/null -w "Dev-login HTTP Code: %{http_code}\n" -X POST "${CF_DOMAIN}/api/auth/dev-login" -H "Content-Type: application/json" -d '{}'
# Expected: 404 (Not Found)
```

---

## Stage 9: Rollback Procedures (Application vs Database)

### Level 1: Application Rollback (Schema Unaffected)
If a container fails health checks or an unhandled frontend bug is discovered, execute an application rollback. **The database is not modified.**

```bash
cd /opt/vit-carpool
./scripts/rollback.sh
```
*`scripts/rollback.sh` restores `.prev_api_image` and `.prev_web_image` and restarts Docker Compose without dropping data.*

### Level 2: Database Restoration (Destructive Disaster Recovery)
> [!CAUTION]
> **RESTRICTED PROCEDURE: Requires explicit written approval from platform owner.**  
> AWS RDS cannot restore over an existing database in-place. Restoring creates a **new RDS instance** with a new endpoint.

```bash
# 1. Stop application containers to prevent partial transactions
cd /opt/vit-carpool
docker compose -f docker-compose.prod.yml down

# 2. Restore DB snapshot into a new RDS instance with identical networking parameters:
#    - Subnet Group: vit-carpool-db-subnet-group
#    - Security Group: sg-090d2699bc8092a8d
#    - Instance Class: db.t4g.micro
#    - Storage: gp3 with StorageEncrypted: true
RESTORED_DB_ID="vit-carpool-prod-db-restored"

aws rds restore-db-instance-from-db-snapshot \
  --db-instance-identifier "$RESTORED_DB_ID" \
  --db-snapshot-identifier "$SNAPSHOT_ID" \
  --db-subnet-group-name "vit-carpool-db-subnet-group" \
  --vpc-security-group-ids "sg-090d2699bc8092a8d" \
  --db-instance-class "db.t4g.micro" \
  --storage-type "gp3" \
  --region ap-southeast-2

echo "Waiting for restored database instance to become available..."
aws rds wait db-instance-available \
  --db-instance-identifier "$RESTORED_DB_ID" \
  --region ap-southeast-2

# 3. Retrieve the endpoint of the restored database
NEW_DB_HOST=$(aws rds describe-db-instances \
  --db-instance-identifier "$RESTORED_DB_ID" \
  --region ap-southeast-2 \
  --query "DBInstances[0].Endpoint.Address" \
  --output text)

echo "Restored DB endpoint: $NEW_DB_HOST"

# 4. Update DATABASE_URL in /opt/vit-carpool/.env.production with the new endpoint
sed -i "s/@.*:5432\/vit_carpool_prod/@${NEW_DB_HOST}:5432\/vit_carpool_prod/" /opt/vit-carpool/.env.production

# 5. Restart application containers with previous working images
./scripts/rollback.sh
```

---

## Stage 10: Closed-Beta Sign-Off Verification

1. Designated Super Admin visits `https://d2yrkhtmwbyxt8.cloudfront.net/admin`.
2. Signs in with `vitcarpool.app@gmail.com`.
3. Verifies receipt of 6-digit MFA challenge code via AWS SES.
4. Enters Operations Command Centre; verifies all 10 dashboard sections return HTTP 200.
5. Elevates the beta deployment status to active.
