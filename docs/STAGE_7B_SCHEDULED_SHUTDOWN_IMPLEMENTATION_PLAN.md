# Stage 7B: Scheduled Shutdown & Startup Implementation Plan (Revised)
**Project:** VIT Chennai Carpool  
**Target Environment:** AWS `ap-southeast-2` (Sydney)  
**Target Instance:** `i-05f093ca0e4468d34` (`t4g.small`)  
**Target Database:** `vit-carpool-prod-db` (`db.t4g.micro`, PostgreSQL 16.15 + PostGIS)  
**Public Hostname:** `https://d2yrkhtmwbyxt8.cloudfront.net`  
**Distribution ID:** `E2Y4W8ZL50MVD3`  
**Status:** **REVISED FOR FINAL APPROVAL — STRICT ASSESSMENT ONLY**

---

## 1. Updated Operational Schedule

The daily operating window is aligned with university commute hours:

* **Daily Startup:** `6:00 AM IST` (00:30 UTC)
* **Daily Shutdown:** `10:00 PM IST` (16:30 UTC)
* **Timezone:** `Asia/Kolkata`
* **Operating Hours:** 16 hours ON / 8 hours OFF per day (480 operating hours / 250 stopped hours per 30-day month).

---

## 2. Mandatory Safeguards & Architecture Invariants

1. **Active Ride Protection (Strict Safety Policy):**
   * At 10:00 PM IST, the orchestrator queries PostgreSQL to detect active operations:
     ```sql
     SELECT 
       (SELECT COUNT(*) FROM rides WHERE status = 'IN_PROGRESS') AS in_progress_rides,
       (SELECT COUNT(*) FROM ride_tracking_sessions WHERE ended_at IS NULL AND is_stale = FALSE) AS active_tracking_sessions;
     ```
   * If any active rides or live tracking sessions exist, a **15-minute grace period** is initiated.
   * If active operations still remain after 15 minutes:
     * **THE SHUTDOWN IS COMPLETELY SKIPPED.**
     * The system logs a high-visibility warning to CloudWatch and publishes an SNS notification.
     * EC2, RDS, and Docker containers remain running normally until the next scheduled cycle.
     * **No active ride, student trip, or driver tracking session will ever be forcibly terminated.**
2. **CloudFront Dynamic Origin Realignment (Method 1):**
   * Preserves all 8 cache behaviors (`/api/*`, `/socket.io/*`, `/tracking*`, `/uploads*`, `/health`, `/sw.js`, `/assets/*`, and `Default (*)`).
   * Preserves all cache policies, query string forwarding, cookie forwarding, and origin request policies.
   * Preserves the 256-bit `X-Origin-Verify` origin custom header in memory (`ec00d20e3dd5...`).
   * Fetches latest configuration via `get_distribution_config` with `ETag`.
   * Updates only `Origins.Items[0].DomainName` to the new EC2 Public DNS using `update_distribution(IfMatch=ETag)`.
   * Waits for distribution deployment (`Status == 'Deployed'`) before verifying edge connectivity.
3. **Database & Infrastructure Invariants:**
   * **RDS is never recreated or terminated.** All data, PostGIS extensions, roles, and automated backups remain 100% untouched.
   * **RDS Startup Polling:** Implements robust polling with a **10-minute timeout** (40 checks at 15s intervals). EC2 startup is strictly gated until RDS reports `available`.
   * **Graceful EC2 Stop:** At shutdown, containers receive SIGTERM and graceful drainage (`docker compose stop`) before EC2 poweroff.
   * **RDS Stopped Last:** RDS is stopped **only after EC2 reaches the `stopped` state**, eliminating WAL journal truncation risks.
   * **No Elastic IP:** Avoids the \$3.65/mo unattached EIP charge.
   * **Public URL Preserved:** `https://d2yrkhtmwbyxt8.cloudfront.net` remains the single public entry point.

---

## 3. End-to-End Orchestration Sequence

```mermaid
sequenceDiagram
    autonumber
    participant EB as EventBridge Scheduler (Asia/Kolkata)
    participant Lambda as vit-carpool-scheduler (Python 3.12)
    participant RDS as RDS (vit-carpool-prod-db)
    participant EC2 as EC2 (i-05f093ca0e4468d34)
    participant CF as CloudFront (d2yrkhtmwbyxt8)
    participant SNS as SNS (vit-carpool-alerts)

    Note over EB,SNS: === MORNING STARTUP (6:00 AM IST) ===
    EB->>Lambda: Trigger Startup {"action": "START"}
    Lambda->>RDS: start_db_instance()
    Lambda->>RDS: Poll describe_db_instances() (Up to 10m timeout)
    alt RDS fails to become available within 10m
        Lambda->>SNS: Publish Alert "RDS Startup Timeout"
        Lambda-->>EB: Abort Startup (EC2 remains stopped)
    else RDS available
        Lambda->>EC2: start_instances()
        Lambda->>EC2: Poll until state == 'running'
        Lambda->>EC2: Retrieve new PublicDnsName
        Lambda->>CF: get_distribution_config() -> get ETag
        Lambda->>CF: update_distribution(DomainName=new_dns, IfMatch=ETag)
        Lambda->>CF: Poll get_distribution() until Status == 'Deployed'
        Lambda->>EC2: SSM RunCommand: Verify Caddy, API, Web, Postgres
        Lambda->>CF: Verify https://d2yrkhtmwbyxt8.cloudfront.net/health (HTTP 200)
        Lambda->>SNS: Publish "Platform Successfully Started & Verified"
    end

    Note over EB,SNS: === NIGHTLY SHUTDOWN (10:00 PM IST) ===
    EB->>Lambda: Trigger Shutdown {"action": "STOP"}
    Lambda->>EC2: SSM RunCommand: Check active rides & tracking sessions
    alt Active rides exist at 10:00 PM
        Lambda->>Lambda: Sleep 15-minute grace period
        Lambda->>EC2: Re-check active rides
        alt Active rides STILL exist after grace period
            Lambda->>SNS: Publish "Shutdown SKIPPED - Active Rides In Progress"
            Lambda-->>EB: Exit cleanly (Services remain running)
        end
    end
    Lambda->>EC2: SSM RunCommand: docker compose stop (Graceful drain)
    Lambda->>EC2: stop_instances()
    Lambda->>EC2: Poll until state == 'stopped'
    Lambda->>RDS: stop_db_instance() (Only after EC2 is confirmed stopped)
    Lambda->>RDS: Poll until status == 'stopped'
    Lambda->>SNS: Publish "Platform Successfully Stopped Overnight"
```

---

## 4. Complete List of AWS Resources to be Created or Modified

| Action | Resource Name | Resource Type | Purpose | Additional Monthly Cost |
| :--- | :--- | :--- | :--- | :---: |
| **CREATE** | `vit-carpool-scheduler` | AWS Lambda (Python 3.12, 128 MB) | Startup, shutdown, CloudFront ETag update, and health verification orchestrator | **\$0.00** (Free Tier) |
| **CREATE** | `vit-carpool-startup-schedule` | EventBridge Schedule | Triggers Lambda daily at `6:00 AM IST` (`cron(0 6 * * ? *)`, timezone `Asia/Kolkata`) | **\$0.00** (Free Tier) |
| **CREATE** | `vit-carpool-shutdown-schedule` | EventBridge Schedule | Triggers Lambda daily at `10:00 PM IST` (`cron(0 22 * * ? *)`, timezone `Asia/Kolkata`) | **\$0.00** (Free Tier) |
| **CREATE** | `VITCarpoolSchedulerRole` | IAM Service Role | Scoped least-privilege role for Lambda and EventBridge | **\$0.00** (Free) |
| **CREATE** | `vit-carpool-alerts` | Amazon SNS Topic | Email alerting for failed operations and skipped shutdowns | **\$0.00** (Free Tier) |
| **CREATE** | `/aws/lambda/vit-carpool-scheduler` | CloudWatch Log Group | 14-day retention for scheduler execution logs | **\$0.00** (Free Tier) |
| **MODIFY** | `d2yrkhtmwbyxt8.cloudfront.net` | CloudFront Distribution | Only `Origins[0].DomainName` is updated daily to match the new EC2 Public DNS | **\$0.00** (Free) |
| **UNTOUCHED**| `i-05f093ca0e4468d34` | EC2 Instance | Configuration, storage, and networking unchanged | \$0.00 |
| **UNTOUCHED**| `vit-carpool-prod-db` | RDS Instance | PostgreSQL data, storage, class, and backups unchanged | \$0.00 |
| **UNTOUCHED**| `vpc-064578b7e6efa8f6c` | VPC & Subnets | Security groups, route tables, endpoints unchanged | \$0.00 |
| **TOTAL** | — | — | **Total Additional Infrastructure Cost** | **\$0.00 / month** |

---

## 5. IAM Policy Specification (Least Privilege)

The role `VITCarpoolSchedulerRole` will contain exactly one scoped inline policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "EC2ScopedControl",
      "Effect": "Allow",
      "Action": [
        "ec2:StartInstances",
        "ec2:StopInstances"
      ],
      "Resource": "arn:aws:ec2:ap-southeast-2:575936991768:instance/i-05f093ca0e4468d34"
    },
    {
      "Sid": "EC2DescribeInstances",
      "Effect": "Allow",
      "Action": "ec2:DescribeInstances",
      "Resource": "*"
    },
    {
      "Sid": "RDSScopedControl",
      "Effect": "Allow",
      "Action": [
        "rds:StartDBInstance",
        "rds:StopDBInstance",
        "rds:DescribeDBInstances"
      ],
      "Resource": "arn:aws:rds:ap-southeast-2:575936991768:db:vit-carpool-prod-db"
    },
    {
      "Sid": "CloudFrontScopedOriginUpdate",
      "Effect": "Allow",
      "Action": [
        "cloudfront:GetDistribution",
        "cloudfront:GetDistributionConfig",
        "cloudfront:UpdateDistribution"
      ],
      "Resource": "arn:aws:cloudfront::575936991768:distribution/E2Y4W8ZL50MVD3"
    },
    {
      "Sid": "SSMScopedExecution",
      "Effect": "Allow",
      "Action": "ssm:SendCommand",
      "Resource": [
        "arn:aws:ec2:ap-southeast-2:575936991768:instance/i-05f093ca0e4468d34",
        "arn:aws:ssm:ap-southeast-2::document/AWS-RunShellScript"
      ]
    },
    {
      "Sid": "SSMInvocationCheck",
      "Effect": "Allow",
      "Action": "ssm:GetCommandInvocation",
      "Resource": "arn:aws:ssm:ap-southeast-2:575936991768:*"
    },
    {
      "Sid": "SNSPublishAlerts",
      "Effect": "Allow",
      "Action": "sns:Publish",
      "Resource": "arn:aws:sns:ap-southeast-2:575936991768:vit-carpool-alerts"
    },
    {
      "Sid": "CloudWatchLogging",
      "Effect": "Allow",
      "Action": [
        "logs:CreateLogGroup",
        "logs:CreateLogStream",
        "logs:PutLogEvents"
      ],
      "Resource": "arn:aws:logs:ap-southeast-2:575936991768:log-group:/aws/lambda/vit-carpool-scheduler:*"
    }
  ]
}
```

---

## 6. Cost Projections (6:00 AM – 10:00 PM Operating Schedule)

| Resource | Current Baseline (24/7) | Phase 1 (16h Daily Operating Window) | Net Monthly Savings |
| :--- | :---: | :---: | :---: |
| **EC2 Compute (`t4g.small`, 480 hrs)** | \$15.77 | **\$10.37** | -\$5.40 |
| **RDS Compute (`db.t4g.micro`, 480 hrs)**| \$13.14 | **\$8.64** | -\$4.50 |
| **EC2 Root EBS Storage (30 GB gp3)** | \$2.88 | **\$2.88** | \$0.00 (Fixed) |
| **RDS Storage (30 GB gp3)** | \$3.45 | **\$3.45** | \$0.00 (Fixed) |
| **Public IPv4 Address (Method 1 Dynamic)**| \$3.65 | **\$2.40** | -\$1.25 |
| **Orchestrator Lambda & EventBridge**| \$0.00 | **\$0.00** | \$0.00 (Free Tier) |
| **CloudFront / S3 Gateway** | \$0.00 | **\$0.00** | \$0.00 (Free Tier) |
| **Total Monthly Spend** | **\$38.89 / mo** | **\$27.74 / mo** | **-\$11.15 / month** |
| **Savings Percentage** | — | **28.7% Reduction** | — |
| **Credit Runway (\$114.13 Remaining)**| **~2.9 months** | **~4.1 months (+1.2 months)** | **Extends through late March 2027** |

---

## 7. Manual Controls & Rollback Procedures

### Manual Override Commands
* **Disable Startup Schedule:**
  ```bash
  aws scheduler update-schedule --name vit-carpool-startup-schedule --state DISABLED
  ```
* **Disable Shutdown Schedule:**
  ```bash
  aws scheduler update-schedule --name vit-carpool-shutdown-schedule --state DISABLED
  ```
* **Immediate Manual Startup (via CLI or Console):**
  ```bash
  aws rds start-db-instance --db-instance-identifier vit-carpool-prod-db --region ap-southeast-2
  # Once RDS is available:
  aws ec2 start-instances --instance-ids i-05f093ca0e4468d34 --region ap-southeast-2
  ```
* **Immediate Manual Shutdown:**
  ```bash
  # Inside EC2: docker compose stop
  aws ec2 stop-instances --instance-ids i-05f093ca0e4468d34 --region ap-southeast-2
  # Once EC2 is stopped:
  aws rds stop-db-instance --db-instance-identifier vit-carpool-prod-db --region ap-southeast-2
  ```
* **Manual Trigger of Scheduler Lambda:**
  ```bash
  # Run startup sequence manually:
  aws lambda invoke --function-name vit-carpool-scheduler --payload '{"action": "START"}' --cli-binary-format raw-in-base64-out /tmp/res.json
  # Run shutdown sequence manually:
  aws lambda invoke --function-name vit-carpool-scheduler --payload '{"action": "STOP"}' --cli-binary-format raw-in-base64-out /tmp/res.json
  ```
