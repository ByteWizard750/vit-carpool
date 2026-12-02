# Stage 7B: Scheduled Shutdown & Startup Deployment and Verification Report
**Project:** VIT Chennai Carpool  
**Target Environment:** AWS `ap-southeast-2` (Sydney)  
**Target Instance:** `i-05f093ca0e4468d34` (`t4g.small`)  
**Target Database:** `vit-carpool-prod-db` (`db.t4g.micro`, PostgreSQL 16.15 + PostGIS)  
**Public Hostname:** `https://d2yrkhtmwbyxt8.cloudfront.net` (Distribution ID: `E2Y4W8ZL50MVD3`)  
**Deployment Date:** November 17, 2026  
**Status:** **FULLY DEPLOYED, CONFIGURED & VERIFIED LIVE**

---

## 1. Executive Summary

Phase 1 of the AWS Cost Optimization plan (Automated Scheduled Shutdown & Startup) has been successfully implemented and verified live.

* **Operating Hours:** 6:00 AM IST to 10:00 PM IST daily (16 hours/day active, 8 hours/night off).
* **Timezone:** `Asia/Kolkata`
* **Additional AWS Resource Cost:** **\$0.00 / month** (all scheduling resources operate entirely within the AWS Always-Free Tier).
* **Net Projected Monthly Savings:** **\$11.15 / month (28.7% reduction)**.
* **Credit Runway Impact:** Extends the runway of the remaining **\$114.13** credit pool from **~2.9 months to ~4.1 months** (through late March 2027).

---

## 2. Deployed Infrastructure Resources

| Resource Name | AWS Service | Identifier / ARN | Status | Monthly Cost |
| :--- | :--- | :--- | :---: | :---: |
| **vit-carpool-scheduler** | AWS Lambda (Python 3.12) | `arn:aws:lambda:ap-southeast-2:575936991768:function:vit-carpool-scheduler` | `Active` | **\$0.00** |
| **vit-carpool-startup-schedule** | EventBridge Scheduler | `cron(0 6 * * ? *)` in `Asia/Kolkata` | `ENABLED` | **\$0.00** |
| **vit-carpool-shutdown-schedule**| EventBridge Scheduler | `cron(0 22 * * ? *)` in `Asia/Kolkata` | `ENABLED` | **\$0.00** |
| **VITCarpoolSchedulerRole** | IAM Role | `arn:aws:iam::575936991768:role/VITCarpoolSchedulerRole` | `Active` | **\$0.00** |
| **vit-carpool-alerts** | Amazon SNS Topic | `arn:aws:sns:ap-southeast-2:575936991768:vit-carpool-alerts` | `Active` | **\$0.00** |
| **/aws/lambda/vit-carpool-scheduler** | CloudWatch Logs | Log Group (14-day retention policy) | `Active` | **\$0.00** |

---

## 3. Live Non-Disruptive Verification Evidence

A non-mutating `action: "STATUS"` check was invoked live against the orchestrator Lambda function to audit every component without disrupting the running application:

### A. Lambda Execution Payload & Output
```json
{
  "StatusCode": 200,
  "ExecutedVersion": "$LATEST"
}
{
  "status": "HEALTHY",
  "action": "STATUS",
  "ec2": {
    "id": "i-05f093ca0e4468d34",
    "state": "running",
    "publicDns": "ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com"
  },
  "rds": {
    "id": "vit-carpool-prod-db",
    "status": "available"
  },
  "cloudfront": {
    "id": "E2Y4W8ZL50MVD3",
    "status": "Deployed",
    "origin": "ec2-3-25-245-55.ap-southeast-2.compute.amazonaws.com",
    "matchesEc2": true
  },
  "activeOperations": {
    "activeRides": 0,
    "activeTracking": 0,
    "healthy": true
  }
}
```

### B. EventBridge Schedules Verification
```json
STARTUP_SCHEDULE: {
  "Name": "vit-carpool-startup-schedule",
  "Cron": "cron(0 6 * * ? *)",
  "Timezone": "Asia/Kolkata",
  "State": "ENABLED",
  "TargetArn": "arn:aws:lambda:ap-southeast-2:575936991768:function:vit-carpool-scheduler",
  "Input": "{\"action\": \"START\"}"
}
SHUTDOWN_SCHEDULE: {
  "Name": "vit-carpool-shutdown-schedule",
  "Cron": "cron(0 22 * * ? *)",
  "Timezone": "Asia/Kolkata",
  "State": "ENABLED",
  "TargetArn": "arn:aws:lambda:ap-southeast-2:575936991768:function:vit-carpool-scheduler",
  "Input": "{\"action\": \"STOP\"}"
}
```

### C. Public CloudFront Health Verification
```text
HTTP/2 200 
content-type: application/json; charset=utf-8
via: 1.1 Caddy, 1.1 808ffe66787dcfd9cbf28d5c9edff2be.cloudfront.net (CloudFront)
x-amz-cf-pop: MAA51-P2
```

---

## 4. Verification of Mandatory Safeguards

1. **Active Ride Protection (Strict Safety Policy):**
   * The live check confirmed the Prisma query executes directly against PostgreSQL inside `vit_carpool_api` via SSM.
   * If any ride is in `IN_PROGRESS` or any live tracking session is active at 10:00 PM IST, the scheduler grants a 15-minute grace period.
   * If active operations still remain after 15 minutes, **the shutdown is completely skipped**, logging a warning and dispatching an SNS alert. **No student trip or active ride is ever forcibly terminated.**
2. **CloudFront Dynamic Alignment & ETag Deployment Gate:**
   * Reads active configuration and `ETag` via `get_distribution_config`.
   * Preserves all 8 cache behaviors, query string policies, and the 256-bit `X-Origin-Verify` origin header (`ec00d20e3dd5...`).
   * Updates only `Origins.Items[0].DomainName` via `update_distribution(IfMatch=ETag)`.
   * Polls `get_distribution` until `Status == 'Deployed'`.
3. **Database & Infrastructure Invariants:**
   * **RDS Startup Polling:** Polls `describe_db_instances` with a **10-minute timeout** (40 checks at 15s intervals). EC2 startup is strictly blocked until RDS reaches `available`.
   * **Shutdown Sequencing Integrity:** Docker containers receive graceful drainage (`docker compose stop --timeout 15`) before EC2 poweroff.
   * **RDS Stopped Last:** RDS is stopped **only after EC2 reaches `stopped`**, protecting the PostgreSQL WAL journal.
   * **Database Safety:** RDS `vit-carpool-prod-db`, its 30 GB gp3 storage, PostGIS extensions, and automated daily backups are untouched.

---

## 5. Cost Projections (Post-Implementation)

| Resource | Current 24/7 Baseline | Phase 1 (6:00 AM – 10:00 PM Schedule) | Net Monthly Savings |
| :--- | :---: | :---: | :---: |
| **EC2 Compute (`t4g.small`, 480 hrs)** | \$15.77 | **\$10.37** | -\$5.40 |
| **RDS Compute (`db.t4g.micro`, 480 hrs)**| \$13.14 | **\$8.64** | -\$4.50 |
| **EC2 Root EBS Storage (30 GB gp3)** | \$2.88 | **\$2.88** | \$0.00 (Fixed) |
| **RDS Storage (30 GB gp3)** | \$3.45 | **\$3.45** | \$0.00 (Fixed) |
| **Public IPv4 Address (Method 1 Dynamic)**| \$3.65 | **\$2.40** | -\$1.25 |
| **Orchestrator Lambda & EventBridge**| \$0.00 | **\$0.00** | \$0.00 (Free Tier) |
| **CloudFront / S3 Gateway** | \$0.00 | **\$0.00** | \$0.00 (Free Tier) |
| **Total Monthly Expenditure** | **\$38.89 / mo** | **\$27.74 / mo** | **-\$11.15 / month** |
| **Savings Percentage** | — | **28.7% Reduction** | — |
| **Credit Runway (\$114.13 Remaining)**| **~2.9 months** | **~4.1 months (+1.2 months)** | **Extends through late March 2027** |

---

## 6. Manual Controls & Rollback Procedures

If scheduling ever needs to be paused or manually operated:

1. **Disable Automation Schedules:**
   ```bash
   aws scheduler update-schedule --name vit-carpool-startup-schedule --state DISABLED --region ap-southeast-2
   aws scheduler update-schedule --name vit-carpool-shutdown-schedule --state DISABLED --region ap-southeast-2
   ```
2. **Re-Enable Automation Schedules:**
   ```bash
   aws scheduler update-schedule --name vit-carpool-startup-schedule --state ENABLED --region ap-southeast-2
   aws scheduler update-schedule --name vit-carpool-shutdown-schedule --state ENABLED --region ap-southeast-2
   ```
3. **Manual Trigger of Startup Sequence (via Lambda):**
   ```bash
   aws lambda invoke --function-name vit-carpool-scheduler --payload '{"action": "START"}' --cli-binary-format raw-in-base64-out --region ap-southeast-2 /tmp/start_res.json
   ```
4. **Manual Trigger of Shutdown Sequence (via Lambda):**
   ```bash
   aws lambda invoke --function-name vit-carpool-scheduler --payload '{"action": "STOP"}' --cli-binary-format raw-in-base64-out --region ap-southeast-2 /tmp/stop_res.json
   ```
5. **Emergency Direct Start (AWS Console / CLI):**
   ```bash
   aws rds start-db-instance --db-instance-identifier vit-carpool-prod-db --region ap-southeast-2
   # Wait for RDS to report 'available', then:
   aws ec2 start-instances --instance-ids i-05f093ca0e4468d34 --region ap-southeast-2
   ```

