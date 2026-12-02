# AWS Phase 2: EC2 Compute Layer Cost Estimate & Financial Model
**Project:** VIT Chennai Carpool  
**Target AWS Account:** `575936991768`  
**Target Region:** `ap-southeast-2` (Sydney)  
**Currency Benchmark:** USD ($) and Indian Rupee (₹) at **1 USD = ₹84.50 INR**  
**Tax Requirement:** **18% Goods and Services Tax (GST)** applied to all AWS India billings  
**Document Status:** Complete Cent-Accurate Financial Model (Planning Stage)

---

## 1. Executive Financial Summary

This document details the exact, itemized monthly running cost for the Phase 2 EC2 compute layer of the VIT Chennai Carpool platform. It distinguishes between a minimum staging configuration (`t4g.small`) and the recommended production baseline (`t4g.medium`), incorporates the mandatory AWS public IPv4 address fee, accounts for encrypted EBS `gp3` storage, models data transfer limits, and calculates the mandatory 18% Indian GST.

### Summary Cost Comparison (Compute Layer Only)

| Deployment Option | Memory / vCPU | Monthly Base (USD) | Base (INR) | Monthly with 18% GST (USD) | Total Monthly with GST (INR) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Tier 1: Staging / Minimum Viable** | 2 GB / 2 vCPU | **\$19.79** | ₹1,672 | **\$23.35** | **₹1,973 / month** |
| **Tier 2: Production Stable (Recommended)** | 4 GB / 2 vCPU | **\$33.02** | ₹2,790 | **\$38.96** | **₹3,292 / month** |

> [!NOTE]
> Tier 2 (`t4g.medium`) incurs an incremental cost of **\$15.61 / month (~₹1,319 / mo incl. GST)** over Tier 1. This investment doubles available RAM from 2 GB to 4 GB, eliminating Linux kernel Out-Of-Memory (OOM) crashes during concurrent student commute spikes and Prisma database migrations.

---

## 2. Detailed Itemized Cost Breakdown

Pricing rates reflect official AWS Sydney (`ap-southeast-2`) published rates as of November 2026.

### 2.1 Tier 1: Minimum Staging Compute (`t4g.small`)

| Cost Component | Pricing Metric | Unit Cost (USD) | Quantity | Monthly Base (USD) | Monthly Base (INR) | Monthly with 18% GST (INR) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **EC2 Compute** | `t4g.small` (2 vCPU, 2 GB RAM, ARM64 Graviton2) | \$0.0168 / hr | 730 hrs | \$12.264 | ₹1,036.31 | ₹1,222.84 |
| **In-Use Public IPv4** | AWS Public IPv4 Address Charge | \$0.0050 / hr | 730 hrs | \$3.650 | ₹308.43 | ₹363.94 |
| **EBS Storage** | 30 GB `gp3` SSD Volume | \$0.0960 / GB-mo | 30 GB | \$2.880 | ₹243.36 | ₹287.16 |
| **EBS IOPS & Throughput**| Baseline 3,000 IOPS & 125 MB/s | Free baseline | — | \$0.000 | ₹0.00 | ₹0.00 |
| **S3 Gateway Endpoint**| Gateway Endpoint (`vpce-00e4edb28db725cba`) | Free | 1 Endpoint | \$0.000 | ₹0.00 | ₹0.00 |
| **Data Transfer (Egress)**| Public Internet Egress via IGW | First 100 GB Free | ~15 GB | \$0.000 | ₹0.00 | ₹0.00 |
| **CloudWatch Logs** | Ingestion & Storage for Container Logs | \$0.50 / GB | ~2 GB | \$1.000 | ₹84.50 | ₹99.71 |
| **SSM Session Manager** | Terminal Management via IAM & TLS | Free | 1 Instance | \$0.000 | ₹0.00 | ₹0.00 |
| **SUBTOTAL (Tier 1)** | — | — | — | **\$19.79** | **₹1,672.60** | **₹1,973.65** |

---

### 2.2 Tier 2: Recommended Production Baseline (`t4g.medium`)

| Cost Component | Pricing Metric | Unit Cost (USD) | Quantity | Monthly Base (USD) | Monthly Base (INR) | Monthly with 18% GST (INR) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **EC2 Compute** | `t4g.medium` (2 vCPU, 4 GB RAM, ARM64 Graviton2) | \$0.0336 / hr | 730 hrs | \$24.528 | ₹2,072.62 | ₹2,445.69 |
| **In-Use Public IPv4** | AWS Public IPv4 Address Charge | \$0.0050 / hr | 730 hrs | \$3.650 | ₹308.43 | ₹363.94 |
| **EBS Storage** | 40 GB `gp3` SSD Volume (OS + Docker cache) | \$0.0960 / GB-mo | 40 GB | \$3.840 | ₹324.48 | ₹382.89 |
| **EBS IOPS & Throughput**| Baseline 3,000 IOPS & 125 MB/s | Free baseline | — | \$0.000 | ₹0.00 | ₹0.00 |
| **S3 Gateway Endpoint**| Gateway Endpoint (`vpce-00e4edb28db725cba`) | Free | 1 Endpoint | \$0.000 | ₹0.00 | ₹0.00 |
| **Data Transfer (Egress)**| Public Internet Egress via IGW | First 100 GB Free | ~30 GB | \$0.000 | ₹0.00 | ₹0.00 |
| **CloudWatch Logs** | Ingestion & Storage for Container Logs | \$0.50 / GB | ~2 GB | \$1.000 | ₹84.50 | ₹99.71 |
| **SSM Session Manager** | Terminal Management via IAM & TLS | Free | 1 Instance | \$0.000 | ₹0.00 | ₹0.00 |
| **SUBTOTAL (Tier 2)** | — | — | — | **\$33.02** | **₹2,790.03** | **₹3,292.23** |

---

## 3. Cumulative Full-Stack Cost Projection

When the Phase 2 compute layer is combined with the Phase 1 networking foundation, Phase 3 database, and Phase 4 storage/email, the total monthly production cost is modeled below:

```
                  MONTHLY EXPENSE BREAKDOWN (TIER 2 PRODUCTION)
┌────────────────────────────────────────────────────────┬─────────────┬─────────────┐
│ Component                                              │ Base (USD)  │ Incl. GST   │
├────────────────────────────────────────────────────────┼─────────────┼─────────────┤
│ Phase 1: Networking (VPC, IGW, Subnets, S3 Endpoint)   │   $0.00     │    $0.00    │
│ Phase 2: EC2 Compute (`t4g.medium`, IPv4, 40GB EBS)   │  $33.02     │   $38.96    │
│ Phase 3: RDS PostgreSQL (`db.t4g.small` + 30GB gp3)    │  $28.27     │   $33.36    │
│ Phase 3: RDS Automated Snapshots (14-day retention)    │   $1.90     │    $2.24    │
│ Phase 4: S3 Asset Storage (15 GB standard + requests)  │   $0.45     │    $0.53    │
│ Phase 4: Amazon SES Email OTPs (10,000 emails/mo)      │   $1.00     │    $1.18    │
│ Phase 4: Domain Amortization (~$14/yr, if acquired)    │   $1.17     │    $1.17    │
├────────────────────────────────────────────────────────┼─────────────┼─────────────┤
│ TOTAL FULL-STACK MONTHLY RECURRING RUN RATE            │  $65.81/mo  │  $77.44/mo  │
│                                                        │  (₹5,561)   │  (₹6,544)   │
└────────────────────────────────────────────────────────┴─────────────┴─────────────┘
```

---

## 4. AWS Promotional Credit Burn Rate & Longevity

Assuming a standard AWS Activate / Student credit balance of **\$100.00 USD**:

### 4.1 Compute Layer Only (Phase 2 Isolation)
If only Phase 2 is launched (connecting to external or local staging database):
- Monthly Burn: **\$38.96 / month (incl. GST)**
- Credit Longevity:
  $$\text{Longevity} = \frac{\$100.00}{\$38.96} = \mathbf{2.56\text{ months (approx. 78 days)}}$$

### 4.2 Full-Stack Deployment (Phases 1 through 4)
When the full stack (EC2 + RDS + S3 + SES) is active:
- Monthly Burn: **\$77.44 / month (incl. GST)**
- Credit Longevity:
  $$\text{Longevity} = \frac{\$100.00}{\$77.44} = \mathbf{1.29\text{ months (approx. 39 days)}}$$

---

## 5. Critical Financial Traps & Hard Budget Controls

> [!WARNING] **Passive Alerts vs. Hard Spending Caps:**  
> AWS Budgets and Billing Alarms are purely **passive alerting mechanisms**.  
> **AWS WILL NOT automatically terminate instances, stop databases, or halt billing when a budget threshold is exceeded.**  
> If an administrator ignores budget alert emails, charges will continue accruing to the linked payment method.

### 5.1 Mandatory AWS Budget Configuration
Before provisioning Phase 2, an AWS Budget must be created:
* **Budget Amount:** **\$85.00 / month** (₹7,182.50 INR)
* **Threshold Alert 1 (50% Actual Spend):** Send SNS notification to `vitcarpool.app@gmail.com` at **\$42.50**.
* **Threshold Alert 2 (80% Actual Spend):** Send urgent alert at **\$68.00**.
* **Threshold Alert 3 (100% Forecasted Spend):** Send critical alert if predicted monthly spend reaches **\$85.00**.

### 5.2 Cost Avoidance Invariants
1. **Never Provision a NAT Gateway:** The EC2 instance resides in the public subnet and accesses the internet directly via the Internet Gateway at \$0.00/hr. Provisioning a NAT Gateway would add an unnecessary **\$40.88 / month (~₹3,460 / mo)** plus data processing fees.
2. **Never Create VPC Interface Endpoints:** Interface endpoints cost \$0.01 / hr each (~\$7.30 / mo per endpoint). S3 uses the **free Gateway Endpoint** (`vpce-00e4edb28db725cba`), incurring **\$0.00**.
3. **Release Unused Elastic IPs:** An idle Elastic IP costs \$0.005/hr (\$3.65/mo). Because the public subnet auto-assigns public IPv4 addresses, standalone Elastic IPs are omitted until required.

---

## 6. Financial Sign-Off & Verdict

The financial profile of Phase 2 is **lean, cost-effective, and precisely calculated**:
- Compute running cost: **₹3,292 / month (incl. GST)**
- No hidden egress fees within the 100 GB free tier.
- No NAT Gateway or paid interface endpoint waste.

**FINANCIAL STATUS:** **APPROVED FOR PLANNING (Cent-Accurate Budget Confirmed)**

