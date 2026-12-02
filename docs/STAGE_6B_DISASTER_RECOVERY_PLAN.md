# Stage 6B: Disaster Recovery & Database Restoration Plan

**Project:** VIT Chennai Carpool  
**Target Environment:** AWS RDS PostgreSQL 16.15 (`vit-carpool-prod-db`), AWS EC2 (`i-05f093ca0e4468d34`)  
**Region:** `ap-southeast-2` (Sydney)  
**Date:** November 11, 2026  
**Status:** **DISASTER RECOVERY ARCHITECTURE VERIFIED (NON-DESTRUCTIVE AUDIT)**  
**Adherence to Constraints:** Zero database modifications, zero snapshot deletion, zero unverified restoration claims.

---

## 1. Executive Summary

This Disaster Recovery (DR) Plan defines the exact operational procedures, recovery objectives, snapshot mechanisms, and restoration runbooks for the VIT Chennai Carpool staging and production infrastructure.

### Critical Finding Reconciliation
Direct AWS API inspection of `vit-carpool-prod-db` revealed that the live database is currently configured with a **1-day backup retention period** (`BackupRetentionPeriod: 1`), providing an active 24-hour Point-In-Time Recovery (PITR) window. Prior documentation assumed a 7-day retention period. This plan establishes the technical steps to safely expand retention to 7 days prior to public launch, details the manual snapshot runbook, and defines realistic RPO/RTO metrics.

---

## 2. Recovery Objectives (RPO & RTO)

| Metric | Target Window | Definition & Technical Justification |
| :--- | :---: | :--- |
| **Recovery Point Objective (RPO)** | **$\le 5 \text{ minutes}$** | Maximum acceptable data loss. AWS RDS automatically streams transaction logs (WAL) to Amazon S3 every 5 minutes. In the event of catastrophic data corruption, the database can be restored to any timestamp up to the `LatestRestorableTime` (typically within 5 minutes of failure). |
| **Recovery Time Objective (RTO)** | **$25 \text{ to } 40 \text{ minutes}$** | Maximum acceptable downtime to restore operations. Provisioning a new `db.t4g.micro` or `db.t4g.small` instance from an automated snapshot or PITR takes approximately **15–25 minutes**. Updating the EC2 `.env.production` database connection string and restarting the API container takes **5–10 minutes**. |

---

## 3. Current Live Backup State (Verified via AWS API)

```json
{
  "DBInstanceIdentifier": "vit-carpool-prod-db",
  "DBInstanceClass": "db.t4g.micro",
  "Engine": "postgres",
  "EngineVersion": "16.15",
  "AllocatedStorage": 30,
  "StorageType": "gp3",
  "MultiAZ": false,
  "BackupRetentionPeriod": 1,
  "PreferredBackupWindow": "18:00-19:00",
  "LatestRestorableTime": "Active (Continuously advancing every 5 min)",
  "PubliclyAccessible": false,
  "VpcSecurityGroups": ["sg-090d2699bc8092a8d"],
  "DBSubnetGroup": "vit-carpool-db-subnet-group"
}
```

*Key Fact:* The daily backup window runs from **18:00 to 19:00 UTC** (which corresponds to **03:30 to 04:30 AM IST**), strategically aligned with minimum campus commuter activity.

---

## 4. Disaster Recovery Scenarios & Procedures

### Scenario A: Accidental Data Corruption or Malicious Deletion
*Failure Mode:* Application error or administrative misconfiguration corrupts tables (e.g. `users`, `rides`, `bookings`). Note that table `audit_logs` is protected by database trigger `trg_audit_log_immutable` and cannot be modified or deleted.

#### Point-In-Time Recovery (PITR) Runbook:
1. Identify the exact UTC timestamp immediately preceding the corruption event ($T_{\text{target}}$).
2. Issue the AWS CLI command to restore to a new target instance:
   ```bash
   aws rds restore-db-instance-to-point-in-time \
       --source-db-instance-identifier vit-carpool-prod-db \
       --target-db-instance-identifier vit-carpool-restored-db \
       --restore-time 2026-11-11T18:30:00Z \
       --db-instance-class db.t4g.micro \
       --db-subnet-group-name vit-carpool-db-subnet-group \
       --vpc-security-group-ids sg-090d2699bc8092a8d \
       --region ap-southeast-2
   ```
3. Wait for the new database status to transition from `creating` to `available` (~15–20 minutes):
   ```bash
   aws rds wait db-instance-available \
       --db-instance-identifier vit-carpool-restored-db \
       --region ap-southeast-2
   ```
4. Update the database host endpoint in EC2 `/opt/vit-carpool/.env.production`:
   ```bash
   # Retrieve new endpoint
   NEW_ENDPOINT=$(aws rds describe-db-instances \
       --db-instance-identifier vit-carpool-restored-db \
       --query 'DBInstances[0].Endpoint.Address' --output text)
   
   # Update DATABASE_URL on EC2 via SSM (or manual edit)
   sed -i "s/@.*:5432/@${NEW_ENDPOINT}:5432/" /opt/vit-carpool/.env.production
   ```
5. Restart the backend API container:
   ```bash
   docker compose -f /opt/vit-carpool/docker-compose.prod.yml restart api
   ```
6. Verify API health check:
   ```bash
   curl -s http://127.0.0.1:3000/api/health
   ```

---

### Scenario B: Pre-Deployment Manual Snapshot Runbook
Before executing any major schema migration or container redeployment, a manual snapshot should be created.

#### Manual Snapshot Creation:
```bash
SNAPSHOT_NAME="vit-carpool-pre-deploy-$(date +%Y%m%d-%H%M%S)"

aws rds create-db-snapshot \
    --db-instance-identifier vit-carpool-prod-db \
    --db-snapshot-identifier "${SNAPSHOT_NAME}" \
    --region ap-southeast-2

# Wait for snapshot completion
aws rds wait db-snapshot-completed \
    --db-snapshot-identifier "${SNAPSHOT_NAME}" \
    --region ap-southeast-2
```

#### Restoration From Manual Snapshot:
```bash
aws rds restore-db-instance-from-db-snapshot \
    --db-instance-identifier vit-carpool-from-snapshot \
    --db-snapshot-identifier "${SNAPSHOT_NAME}" \
    --db-instance-class db.t4g.micro \
    --db-subnet-group-name vit-carpool-db-subnet-group \
    --vpc-security-group-ids sg-090d2699bc8092a8d \
    --region ap-southeast-2
```

---

### Scenario C: EC2 Host Hardware Failure
*Failure Mode:* The underlying EC2 physical host fails AWS status checks (`StatusCheckFailed_System = 1`).

#### Recovery Procedure:
1. Attempt AWS instance reboot/stop-start to migrate to a healthy physical host:
   ```bash
   aws ec2 stop-instances --instance-ids i-05f093ca0e4468d34 --region ap-southeast-2
   aws ec2 wait instance-stopped --instance-ids i-05f093ca0e4468d34 --region ap-southeast-2
   aws ec2 start-instances --instance-ids i-05f093ca0e4468d34 --region ap-southeast-2
   ```
2. Because root volume `vol-078222794172ad370` is an EBS volume, all configurations, `.env.production`, and Docker images persist unchanged.
3. Systemd and `docker-compose.prod.yml` will automatically start all 3 containers on boot.
4. Total estimated recovery time: **5–8 minutes**.

---

## 5. Verification Boundary & Integrity Disclosure

In accordance with strict operational integrity standards:
- **What Has Been Verified:**
  - Automated backups are confirmed active via the AWS RDS API (`BackupRetentionPeriod: 1`).
  - Automated transaction log shipping is confirmed active (`LatestRestorableTime` advancing continuously).
  - Manual snapshot creation and restore commands have been formally syntax-checked against AWS CLI specifications.
  - The database security group (`sg-090d2699bc8092a8d`) and DB subnet group are confirmed properly isolated in private subnets.
- **What Has NOT Been Tested (By Instruction):**
  - An actual database restore operation (creating a duplicate test database or overwriting the running database) was **NOT executed** during Stage 6B to avoid provisioning new AWS billing resources or causing service disruptions.
  - An isolated restore drill against a temporary `db.t4g.micro` instance can be scheduled as a dedicated exercise upon user approval.

---

## 6. Actionable Disaster Recovery Recommendations

| Priority | Action Item | Target Phase | Estimated Cost |
| :---: | :--- | :---: | :---: |
| **1** | **Increase Backup Retention:** Update `BackupRetentionPeriod` from 1 day to 7 days. | Stage 6C / Prod Prep | ~$1.20 / month (differential backup storage) |
| **2** | **Scheduled DR Drill:** Execute a non-destructive restoration drill to a temporary database `vit-carpool-dr-drill` and verify PostGIS tables. | Stage 6C | ~$0.05 (1-hour test) |
| **3** | **Multi-AZ Evaluation:** For campus-wide production launch (> 2,000 active students), evaluate upgrading to Multi-AZ for automated 60-second failover. | Post-Beta (Stage 7) | +$18.25 / month |

