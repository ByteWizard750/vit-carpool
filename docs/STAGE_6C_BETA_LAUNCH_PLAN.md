# Stage 6C: Closed Beta Launch Plan & Operations Framework

**Project:** VIT Chennai Carpool  
**Target Audience:** Students, Faculty, and Staff of Vellore Institute of Technology (VIT), Chennai Campus  
**Target Cohort Size:** 50 to 100 Initial Pilot Commuters  
**Date:** November 11, 2026  
**Status:** **OPERATIONAL BETA BLUEPRINT COMPLETE**  
**Verdict:** **READY FOR CONTROLLED CLOSED BETA**

---

## 1. Executive Summary

This Closed Beta Launch Plan details the rollout strategy, operational workflows, safety mechanisms, moderation procedures, incident response runbooks, and legal guardrails for an exclusive pilot of the VIT Chennai Carpool platform.

The pilot focuses on high-density commuter corridors between Chennai suburban transit hubs and the VIT Chennai Vandalur-Kelambakkam campus, providing a safe, verified, cost-sharing carpooling ecosystem for campus members.

---

## 2. Pilot Scope & Corridor Definition

### 2.1 Target Commuter Cohort
- **Cohort Size:** 50–100 pre-registered students and faculty members (approx. 15–20 vehicle owners/drivers and 35–80 regular passenger commuters).
- **Eligibility Criteria:**
  - Must possess an active institutional email address ending strictly in `@vitstudent.ac.in` or `@vit.ac.in`.
  - Must possess a valid VIT registration number (e.g. `21BCE1234`, `22MIS0056`).
  - Drivers must possess a valid Indian Driving Licence (LMV), current vehicle insurance, and registration certificate (RC).

### 2.2 Primary Commute Corridors
```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                              PILOT COMMUTER CORRIDORS                                  │
├────────────────────┬──────────────────────────────────┬────────────────────────────────┤
│ Corridor ID        │ Route Origin & Transit Anchors   │ Campus Destination / Entry     │
├────────────────────┼──────────────────────────────────┼────────────────────────────────┤
│ **Corridor 1 (OMR)**│ Velachery / Sholinganallur /     │ VIT Chennai Main Gate          │
│                    │ Navalur / Kelambakkam Junction   │ (Vandalur-Kelambakkam Road)    │
├────────────────────┼──────────────────────────────────┼────────────────────────────────┤
│ **Corridor 2 (GST)**│ Tambaram Railway Station /       │ VIT Chennai Back Gate          │
│                    │ Chromepet / Perungalathur        │ (Mambakkam Road)               │
├────────────────────┼──────────────────────────────────┼────────────────────────────────┤
│ **Corridor 3 (ECR)**│ Thiruvanmiyur / Akkarai /        │ VIT Chennai Main Gate          │
│                    │ Kovalam / Kelambakkam            │                                │
└────────────────────┴──────────────────────────────────┴────────────────────────────────┘
```

---

## 3. Onboarding & Verification Procedures

### 3.1 Student & Faculty Registration Flow
1. **Institutional Email Verification:** User initiates registration by submitting their VIT email. An automated 6-digit OTP is hashed via HMAC-SHA256 and dispatched.
2. **Profile Completion:** User completes profile (Full Name, Phone Number, WhatsApp Contact, Gender, Year/Department).
3. **PWA Mobile Installation Guide:**
   - **Android / Chrome:** User taps the in-browser "Install App" banner or browser menu "Install VIT Carpool".
   - **iOS / Safari:** User is prompted with an on-screen visual guide: "Tap the Share button (square with arrow) -> Select 'Add to Home Screen'". Launching from Home Screen enables Web Push notifications on iOS 16.4+.

### 3.2 Driver Onboarding & Document Verification
1. **Document Upload:** Driver uploads photos of:
   - Driving Licence (front and back).
   - Vehicle Registration Certificate (RC).
   - Vehicle Photo showing number plate clearly.
   - Uploads are validated via `UploadsService` (magic-byte validation, 5 MB limit, UUID isolation).
2. **Admin Review Queue:** Admin reviews documents in the `/admin/drivers` dashboard, cross-referencing registration number against college records before toggling driver status to `VERIFIED`.

---

## 4. Safety, Moderation & Commute Guardrails

### 4.1 Safety Mechanisms
- **Institutional Identity Guarantee:** Every driver and rider is verified through official university credentials. Zero anonymous or public users can access ride discovery.
- **Boarding OTP Verification:** At ride start, the driver must enter the passenger's 4-digit boarding OTP. The ride cannot transition to `IN_PROGRESS` without OTP confirmation.
- **Real-Time GPS Tracking:** The driver's device streams location updates every 5–8 seconds. Passengers and their designated emergency contacts can observe the vehicle's position on Mapbox live tracking.
- **Campus Emergency SOS Button:** A prominent red SOS button is available during active rides, providing immediate one-tap calling to:
  - VIT Chennai Security Control: `044-3993-1555`
  - National Emergency Services: `112`

### 4.2 Gender-Specific Commute Filtering
- Female students and faculty can filter ride searches to display "Women Only" carpools, where both the driver and all co-passengers are verified female campus members.

### 4.3 Moderation & Review Workflow
- **Mutual Post-Ride Rating:** 1–5 star ratings and feedback tags (e.g. *Punctual*, *Safe Driver*, *Clean Vehicle*, *Courteous*).
- **Automated Flagging:** Any user receiving two or more ratings $\le 2$ stars, or any reported safety complaint, is automatically flagged for review in the Admin Dashboard.
- **Sanctions:** Admin possesses one-click account suspension (`status: SUSPENDED`), immediately invalidating all active JWT tokens via `User.invalidatedBefore`.

---

## 5. Support & Incident Response Protocols

### 5.1 Communication & Support Channels
- **In-App Help Desk:** Ticket submission via `/support` endpoint.
- **Pilot WhatsApp / Telegram Support Group:** Dedicated 24/7 student coordinator channel for rapid issue resolution during commute hours (07:30–09:30 AM and 04:30–06:30 PM IST).
- **Official Admin Email:** `support@vitcarpool.app` (routed to administrator inbox).

### 5.2 Incident Severity Matrix & SLAs

| Severity | Definition | Response SLA | Target Resolution | Escalation Path |
| :---: | :--- | :---: | :---: | :--- |
| **P0 (Critical)** | Commuter safety incident, physical altercation, or platform outage during peak rush hour. | **$\le 15$ minutes** | Immediate | Direct phone call to Campus Security / Head of Student Welfare; Platform emergency maintenance toggle. |
| **P1 (High)** | Driver no-show, booking confirmation failure, GPS tracking frozen. | **$\le 45$ minutes** | $\le 2$ hours | Support team assigns alternative carpool or arranges campus shuttle; driver penalized. |
| **P2 (Medium)** | UI bug, delayed push notification, notification permission issue. | **$\le 4$ hours** | $\le 24$ hours | Bug logged in GitHub issue tracker; patched in next release. |
| **P3 (Low)** | Feature request, profile update request, general inquiry. | **$\le 24$ hours** | $\le 3$ days | Backlogged for post-beta enhancements. |

---

## 6. Operational Monitoring & Rollback Triggers

### 6.1 Pilot Health Thresholds
During the closed beta, the following operational thresholds trigger immediate administrative intervention:
- **API Error Rate:** $> 2.0\%$ over any 15-minute window.
- **API Latency (p95):** $> 500\text{ ms}$ over 5 consecutive minutes.
- **EC2 CPU Utilization:** $> 80\%$ sustained over 10 minutes.
- **RDS Freeable Memory:** $< 150\text{ MB}$.

### 6.2 Rollback Criteria & Procedure
If a critical software defect causes data corruption or prevents commuter boarding:
1. **Activate Maintenance Mode:** Update frontend environment to display an informative maintenance modal: "VIT Carpool Beta is undergoing scheduled maintenance".
2. **Container Image Rollback:** Execute rollback to pre-hardened baseline digests:
   ```bash
   cd /opt/vit-carpool
   cp docker-compose.yml.bak_stage6a docker-compose.yml
   docker compose up -d
   ```
3. **Database Point-In-Time Restoration:** If data corruption occurred, restore database to timestamp preceding incident using documented DR runbook.
4. **Estimated Rollback Duration:** **$\le 4$ minutes** for container rollback; **$\le 30$ minutes** for database PITR.

---

## 7. Legal, Regulatory & Privacy Compliance

### 7.1 Non-Commercial Cost-Sharing Exemption
Under the Indian Motor Vehicles Act (1988) and subsequent Ministry of Road Transport and Highways (MoRTH) guidelines, private vehicles (white number plates) are strictly prohibited from operating as commercial taxis without a transport permit.

**Platform Legal Guardrails:**
- **Strict Cost-Sharing Cap:** The platform enforces a rigid price cap (Rs. 30 to Rs. 80 per seat depending on distance), calculated strictly to offset fuel and toll costs.
- **Zero Profit Margin:** Drivers cannot set arbitrary commercial fares. The pricing formula is hardcoded in `packages/contracts`:
  $$\text{Max Fare} = \frac{\text{Distance (km)} \times \text{Fuel Rate (Rs/km)}}{\text{Vehicle Capacity}}$$
- **Terms of Service Disclosure:** All participants formally agree that the platform is a voluntary, non-profit ride-sharing coordination service between campus peers.

### 7.2 Privacy & Digital Personal Data Protection (DPDP) Act Compliance
- **Purpose Limitation:** Commute telemetry and student details are collected solely for ride coordination and safety verification. Zero personal data is sold, monetized, or shared with third parties.
- **Data Minimization:** GPS coordinates are pruned after ride completion; only aggregated route polyline distance/duration is retained.
- **Right to Erasure:** Users can initiate account deletion at `/api/users/me`, which hermetically deletes vehicle records, ride history, and personal identifiers.
- **Audit Logging:** Administrative actions (e.g. driver approval, account suspension) are permanently recorded in PostgreSQL table `audit_logs`, protected by immutable database trigger `trg_audit_log_immutable`.

