# Stage 6B: Operational Readiness & Monitoring Architecture Report

**Project:** VIT Chennai Carpool  
**Target Environment:** AWS EC2 (`i-05f093ca0e4468d34`), AWS RDS (`vit-carpool-prod-db`)  
**Region:** `ap-southeast-2` (Sydney)  
**Date:** November 11, 2026  
**Status:** **OPERATIONAL ARCHITECTURE DESIGNED (ZERO PAID RESOURCES PROVISIONED)**  
**Adherence to Constraints:** Strictly blueprinting and cost-modeling; no paid CloudWatch alarms, SNS topics, or agent daemons created.

---

## 1. Executive Summary

This report establishes the operational monitoring, log aggregation, and alert engineering blueprint for the VIT Chennai Carpool platform ahead of user-facing operations. 

Currently, the running EC2 instance and RDS database report basic host-level metrics to AWS CloudWatch. However, OS-level RAM, filesystem disk usage, container health, and proactive alert delivery are not yet connected to automated notification channels. This report designs a zero-bloat, budget-compliant monitoring framework leveraging AWS Free Tier limits ($0.00 – $0.50/month), avoiding excessive log ingestion charges while ensuring 24/7 visibility into service availability.

---

## 2. CloudWatch Metric Coverage & Architecture

CloudWatch metrics are partitioned into **Hypervisor-Native Metrics** (automatically provided by AWS without agents) and **OS / Container Metrics** (requiring the Amazon CloudWatch Agent or custom container event reporting):

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                               CLOUDWATCH METRIC DOMAINS                                │
├────────────────────────────────────────────┬───────────────────────────────────────────┤
│ 1. HYPERVISOR METRICS (Native / Zero-Cost) │ 2. OS & AGENT METRICS (Requires CWAgent)  │
├────────────────────────────────────────────┼───────────────────────────────────────────┤
│ • EC2 CPUUtilization (5-min intervals)     │ • MemoryUtilization (mem_used_percent)    │
│ • EC2 NetworkIn / NetworkOut               │ • DiskSpaceUtilization (disk_used_percent)│
│ • EC2 StatusCheckFailed (System & Instance)│ • Docker Container Process State (cgroups)│
│ • RDS CPUUtilization (1-min intervals)     │                                           │
│ • RDS FreeableMemory                       │                                           │
│ • RDS FreeStorageSpace                     │                                           │
│ • RDS DatabaseConnections                  │                                           │
│ • RDS ReadIOPS / WriteIOPS                 │                                           │
└────────────────────────────────────────────┴───────────────────────────────────────────┘
```

---

## 3. Recommended Production Alert Specifications

Five essential alarms have been formulated to detect infrastructure degradation before users experience service interruption:

| Alert ID | Target Resource | Metric Name | Threshold & Condition | Evaluation Window | Recommended Action & Severity |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **ALARM-01** | EC2 Instance (`i-05f093ca0e4468d34`) | `CPUUtilization` | $> 85\%$ for 2 consecutive periods | $2 \times 5 \text{ min} = 10 \text{ min}$ | **WARNING**: Investigate runaway Node.js event loops or traffic surge. |
| **ALARM-02** | EC2 Instance (`i-05f093ca0e4468d34`) | `StatusCheckFailed` | $\ge 1$ (Instance or System failure) | $1 \times 1 \text{ min} = 1 \text{ min}$ | **CRITICAL**: Immediate host reboot or hardware recovery via AWS SSM. |
| **ALARM-03** | RDS DB (`vit-carpool-prod-db`) | `FreeableMemory` | $< 150 \text{ MB}$ for 2 consecutive periods | $2 \times 1 \text{ min} = 2 \text{ min}$ | **CRITICAL**: On a 1 GB `db.t4g.micro` instance, memory $< 150 \text{ MB}$ risks out-of-memory kernel termination. |
| **ALARM-04** | RDS DB (`vit-carpool-prod-db`) | `CPUUtilization` | $> 80\%$ for 3 consecutive periods | $3 \times 1 \text{ min} = 3 \text{ min}$ | **WARNING**: High query load; inspect PostGIS spatial query latency. |
| **ALARM-05** | RDS DB (`vit-carpool-prod-db`) | `FreeStorageSpace` | $< 5000 \text{ MB}$ ($< 5 \text{ GB}$) | $1 \times 5 \text{ min} = 5 \text{ min}$ | **HIGH**: Verify RDS storage autoscaling or prune old audit logs. |

### Container Health & Crash Loop Monitoring
Since Docker containers run on EC2, hypervisor metrics cannot differentiate whether a single container has crashed if the host remains online.
- **Mechanism:** `docker-compose.prod.yml` uses `restart: unless-stopped` to handle transient faults.
- **Monitoring Strategy:** Deploy a lightweight systemd timer or cron job on EC2 that queries `http://127.0.0.1:3000/api/health` every 60 seconds. If the health check fails 3 consecutive times, it emits a metric `ContainerHealthCheckFailed = 1` to CloudWatch via the AWS CLI.

---

## 4. Cost Modeling & CloudWatch Budget Analysis

To prevent unexpected billing on AWS, operational monitoring costs were modeled against AWS pricing schedules:

```
┌──────────────────────────────────────┬─────────────────────────┬──────────────────────┐
│ Operational Component                │ AWS Allocation / Rate   │ Monthly Cost (USD)   │
├──────────────────────────────────────┼─────────────────────────┼──────────────────────┤
│ 5 CloudWatch Metric Alarms           │ 10 Alarms Free Tier     │ $0.00 / month        │
│ (Post Free-Tier Standard Rate)       │ $0.10 per alarm / month │ ($0.50 / month max)  │
│ CloudWatch Basic Metrics (5-min EC2) │ Always Free             │ $0.00 / month        │
│ CloudWatch RDS Performance Metrics   │ Always Free (1-min)     │ $0.00 / month        │
│ SNS Alert Email Topic (Admins)       │ First 1,000 emails Free │ $0.00 / month        │
│ CloudWatch Logs (Optional Ingestion) │ 5 GB / month Free Tier  │ $0.00 / month        │
├──────────────────────────────────────┼─────────────────────────┼──────────────────────┤
│ Total Projected Monitoring Cost      │ —                       │ $0.00 – $0.50 / mo   │
└──────────────────────────────────────┴─────────────────────────┴──────────────────────┘
```

*Cost Containment Guardrail:* Automated log shipping of verbose debug logs is intentionally disabled. Application logs remain in local Docker JSON format with strict rotation (`max-size: 50m`, `max-file: 3`), ensuring zero log ingestion charges.

---

## 5. Log Retention, Redaction & Sensitive Data Protection

### 5.1 Docker Log Rotation
On EC2 `/opt/vit-carpool/docker-compose.prod.yml`, every container enforces log rotation:
```yaml
logging:
  driver: "json-file"
  options:
    max-size: "50m"
    max-file: "3"
```
Maximum cumulative log storage on disk is capped at $50\text{ MB} \times 3 \text{ files} \times 3 \text{ containers} = 450\text{ MB}$, eliminating disk overflow risks on the 30 GB EBS volume.

### 5.2 Sensitive Data Redaction
- **Authentication Passwords / App Passwords:** Redacted by `EmailService` and `AdminAuthService`. Zero secrets appear in logs.
- **OTP Verification Codes:** OTP codes are hashed via salted HMAC-SHA256 prior to database storage. The raw 6-digit integer is never logged or returned in error payloads.
- **JWT Keys:** RSA-256 private keys are loaded from environment variables and never logged.
- **PII Protection:** Passenger phone numbers and email addresses are logged only in structured audit tables (`audit_logs`) accessible exclusively to verified administrators.

---

## 6. Incident Response Framework

```
                          INCIDENT TRIAGE & ESCALATION PATH
  [CloudWatch Alarm / Health Probe Failure]
                     │
                     ▼
       [SNS Email Alert Dispatched]
                     │
                     ▼
  [Step 1: Verify Host via AWS SSM] ──> aws ssm start-session --target i-05f093ca0e4468d34
                     │
                     ▼
  [Step 2: Inspect Container States] ──> docker compose -f docker-compose.prod.yml ps
                     │
                     ▼
  [Step 3: Analyze Container Logs] ───> docker compose -f docker-compose.prod.yml logs --tail=100 api
                     │
                     ▼
  [Step 4: Execute Remediating Action]
         ├─ Container Crash: docker compose restart <service>
         ├─ Database Memory Exhaustion: Restart API / Reboot RDS via AWS Console
         └─ Catastrophic Corrupted State: Execute Stage 6B Disaster Recovery Procedure
```

---

## 7. Operational Readiness Checklist

| Readiness Check | Evaluation | Status | Action Required |
| :--- | :--- | :---: | :--- |
| **Container Auto-Restart** | `restart: unless-stopped` verified in compose configuration | **READY** | None. |
| **Local Disk Space Headroom** | 30 GB EBS gp3 volume with ~22 GB free | **READY** | None. |
| **Docker Log Rotation** | 50m cap across 3 files | **READY** | None. |
| **SSM Least-Privilege Access** | SSH Port 22 closed; IAM profile allows SSM only | **READY** | None. |
| **CloudWatch Alarm Creation** | Alarm definitions prepared; provisioning deferred | **PROPOSED** | Requires user approval before creating AWS alarms. |
| **SNS Topic Provisioning** | Email topic for operational alerts drafted | **PROPOSED** | Requires user approval before creating SNS topic. |

