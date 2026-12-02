# AWS Phase 1 IAM Remediation & Resource-Level Authorization Audit
**Project:** VIT Chennai Carpool  
**Target AWS Account:** `575936991768`  
**Target Region:** `ap-southeast-2` (Sydney)  
**Target Role:** `arn:aws:iam::575936991768:role/VITCarpoolDeployerRole`  
**Inline Policy:** `VITCarpoolDeployerPolicy`  
**Document Status:** Complete & Empirically Validated (Awaiting User Authorization)

---

## 1. Executive Summary & Guardrails

During execution of Phase 1 Gate 2 (Networking Infrastructure Provisioning), the initial deployment created the custom VPC (`vpc-064578b7e6efa8f6c`) and Internet Gateway (`igw-0d4f19a606e2da83f`), but halted at Step 3 (`ec2:CreateSubnet`) due to an IAM `UnauthorizedOperation` error on the parent VPC ARN.

In accordance with strict project instructions:
1. **Preserve Existing Resources:** VPC `vpc-064578b7e6efa8f6c` and Internet Gateway `igw-0d4f19a606e2da83f` belong to this deployment, are live in `ap-southeast-2`, and are strictly preserved. Neither resource will be deleted or modified during remediation.
2. **Zero Default VPC Exposure:** The default VPC (`vpc-04f64d48b62090537`) must remain 100% inaccessible to deployer operations.
3. **Mandatory Tag Enforcement:** All six mandatory request tags (`Project`, `Name`, `Environment`, `ManagedBy`, `Type`, `BootstrapExecutionId`) and the regional constraint (`ap-southeast-2`) must continue to be strictly enforced on all newly created child resources.
4. **Least Privilege:** Remediation is achieved using the narrowest possible statement specifically authorizing creation inside pre-existing VPC resources tagged `Project=vit-carpool`.
5. **No Wildcard Escalation:** No wildcard `*` permissions or unconstrained actions are introduced.

---

## 2. Resource-Level Authorization Deep Dive

In AWS EC2, creating resources that reside *inside* a VPC does not evaluate permissions against a single resource ARN. Instead, IAM checks the action against **two distinct resource entities simultaneously**:

```
                         ┌────────────────────────────────────────────────────────┐
                         │              AWS EC2 API Call Evaluation               │
                         └──────────────────────────┬─────────────────────────────┘
                                                    │
                   ┌────────────────────────────────┴────────────────────────────────┐
                   ▼                                                                 ▼
   ┌───────────────────────────────┐                                 ┌───────────────────────────────┐
   │         Child Resource        │                                 │       Parent / Dependent      │
   │  (Resource being instantiated)│                                 │    (Pre-existing container)   │
   ├───────────────────────────────┤                                 ├───────────────────────────────┤
   │ Subnet, RouteTable, Endpoint, │                                 │ VPC                           │
   │ SecurityGroup                 │                                 │ (or Route Table for VPCE)     │
   │                               │                                 │                               │
   │ Context Keys:                 │                                 │ Context Keys:                 │
   │ - aws:RequestTag/Project      │                                 │ - aws:ResourceTag/Project     │
   │ - aws:TagKeys                 │                                 │ - aws:RequestedRegion         │
   │ - aws:RequestedRegion         │                                 │ (aws:RequestTag is NULL)      │
   └───────────────────────────────┘                                 └───────────────────────────────┘
```

### Authorization Requirements per Affected API Action

| API Action | Child Resource (Evaluates `aws:RequestTag`) | Parent/Dependent Resource (Evaluates `aws:ResourceTag`) | Why the Original Gate 1 Policy Failed |
| :--- | :--- | :--- | :--- |
| **`ec2:CreateSubnet`** | `arn:aws:ec2:ap-southeast-2:575936991768:subnet/*` | `arn:aws:ec2:ap-southeast-2:575936991768:vpc/${VpcId}` | Statement 1 required `aws:RequestTag/Project = vit-carpool`. When IAM checked the existing VPC ARN, `aws:RequestTag` was null, causing an authorization denial. |
| **`ec2:CreateRouteTable`** | `arn:aws:ec2:ap-southeast-2:575936991768:route-table/*` | `arn:aws:ec2:ap-southeast-2:575936991768:vpc/${VpcId}` | Same failure mechanism: child route table passes `aws:RequestTag`, but parent VPC check fails. |
| **`ec2:CreateVpcEndpoint`** | `arn:aws:ec2:ap-southeast-2:575936991768:vpc-endpoint/*` | 1. `arn:aws:ec2:ap-southeast-2:575936991768:vpc/${VpcId}`<br>2. `arn:aws:ec2:ap-southeast-2:575936991768:route-table/*` (when associating route tables on gateway creation) | Child endpoint passes `aws:RequestTag`, but parent VPC and associated route tables require `aws:ResourceTag`. |
| **`ec2:CreateSecurityGroup`** | `arn:aws:ec2:ap-southeast-2:575936991768:security-group/*` | `arn:aws:ec2:ap-southeast-2:575936991768:vpc/${VpcId}` | Child SG passes `aws:RequestTag`, but parent VPC check requires `aws:ResourceTag`. |

---

## 3. The Remediated Policy Statement

To resolve this authorization boundary while strictly honoring the principle of least privilege, we introduce the statement `VPCNetworkingCreateInsideTaggedVPC`:

```json
{
  "Sid": "VPCNetworkingCreateInsideTaggedVPC",
  "Effect": "Allow",
  "Action": [
    "ec2:CreateSubnet",
    "ec2:CreateRouteTable",
    "ec2:CreateVpcEndpoint",
    "ec2:CreateSecurityGroup"
  ],
  "Resource": [
    "arn:aws:ec2:ap-southeast-2:575936991768:vpc/*",
    "arn:aws:ec2:ap-southeast-2:575936991768:route-table/*"
  ],
  "Condition": {
    "StringEquals": {
      "aws:ResourceTag/Project": "vit-carpool",
      "aws:RequestedRegion": "ap-southeast-2"
    }
  }
}
```

### Security & Invariant Proofs
1. **Target Account & Region Isolation:** ARNs are strictly restricted to `arn:aws:ec2:ap-southeast-2:575936991768:*`.
2. **Default VPC Isolation:** The default VPC (`vpc-04f64d48b62090537`) has no `Project` tag. Any attempt to invoke `CreateSubnet`, `CreateRouteTable`, `CreateVpcEndpoint`, or `CreateSecurityGroup` targeting the default VPC evaluates to `implicitDeny`.
3. **Child Resource Tagging Preservation:** Statement 1 (`VPCNetworkingCreationTaggedOnly`) remains completely unchanged. All child resources MUST still pass:
   - `aws:RequestTag/Project = vit-carpool`
   - `aws:RequestedRegion = ap-southeast-2`
   - `ForAllValues:StringEquals: aws:TagKeys` containing only `["Project", "Name", "Environment", "ManagedBy", "Type", "BootstrapExecutionId"]`.
4. **No Untagged Resources:** A caller cannot create an untagged or improperly tagged subnet inside the VPC because the child resource check will immediately fail Statement 1.

---

## 4. Policy Before-and-After Unified Diff

File: [`scripts/iam-deployer-policy-proposed.json`](file:///Users/rohan/Vit-Carpool/scripts/iam-deployer-policy-proposed.json)

```diff
--- scripts/iam-deployer-policy.json
+++ scripts/iam-deployer-policy-proposed.json
@@ -28,6 +28,26 @@
             "Type",
             "BootstrapExecutionId"
           ]
+        }
+      }
+    },
+    {
+      "Sid": "VPCNetworkingCreateInsideTaggedVPC",
+      "Effect": "Allow",
+      "Action": [
+        "ec2:CreateSubnet",
+        "ec2:CreateRouteTable",
+        "ec2:CreateVpcEndpoint",
+        "ec2:CreateSecurityGroup"
+      ],
+      "Resource": [
+        "arn:aws:ec2:ap-southeast-2:575936991768:vpc/*",
+        "arn:aws:ec2:ap-southeast-2:575936991768:route-table/*"
+      ],
+      "Condition": {
+        "StringEquals": {
+          "aws:ResourceTag/Project": "vit-carpool",
+          "aws:RequestedRegion": "ap-southeast-2"
         }
       }
     },
```

---

## 5. Live AWS Access Analyzer Validation Results

The proposed policy was validated live against AWS IAM Access Analyzer using the authenticated CloudShell environment in Sydney (`ap-southeast-2`):

```json
{
  "status": "PASSED",
  "finding_count": 0,
  "findings": []
}
```

- **Errors:** `0`
- **Security Warnings:** `0`
- **Suggestions / General Warnings:** `0`

---

## 6. Live IAM Policy Simulation & Boundary Verification

The proposed policy was evaluated live via the AWS IAM Policy Simulation API (`iam.simulate_custom_policy`) across 5 comprehensive test cases:

| Test Case | Simulated Request | Simulated Context Entries | Expected Outcome | Empirical Result |
| :--- | :--- | :--- | :--- | :--- |
| **Case A** | `ec2:CreateSubnet` on Child Subnet (`subnet/*`) | `RequestTag/Project=vit-carpool`<br>`TagKeys=[all 6 keys]`<br>`Region=ap-southeast-2` | `allowed` | **`allowed`** |
| **Case B** | `ec2:CreateSubnet` Missing `Project` Tag | `TagKeys=['Name', 'Environment']`<br>`Region=ap-southeast-2` | `implicitDeny` | **`implicitDeny`** |
| **Case C** | `ec2:CreateSubnet` with Unauthorized Tag Key | `RequestTag/Project=vit-carpool`<br>`TagKeys=['Project', 'UnauthorizedKey']` | `implicitDeny` | **`implicitDeny`** |
| **Case D** | `ec2:CreateSubnet` Parent Check on Default VPC (`vpc-04f64d48b62090537`) | `Region=ap-southeast-2`<br>(No `Project` tag on resource) | `implicitDeny` | **`implicitDeny`** |
| **Case E** | `ec2:CreateSubnet` in Foreign Region (`us-east-1`) | `ResourceTag/Project=vit-carpool`<br>`Region=us-east-1` | `implicitDeny` | **`implicitDeny`** |

### Evaluation on Live Project VPC (`vpc-064578b7e6efa8f6c`)
All four API operations were simulated against `arn:aws:ec2:ap-southeast-2:575936991768:vpc/vpc-064578b7e6efa8f6c` with `aws:ResourceTag/Project = vit-carpool`:
- `ec2:CreateSubnet`: **`allowed`**
- `ec2:CreateRouteTable`: **`allowed`**
- `ec2:CreateVpcEndpoint`: **`allowed`**
- `ec2:CreateSecurityGroup`: **`allowed`**

---

## 7. Confirmation of Existing Resource State

The existing resources were independently queried in `ap-southeast-2` immediately prior to completing this audit:

```json
{
  "vpc_id": "vpc-064578b7e6efa8f6c",
  "vpc_state": "available",
  "cidr": "10.0.0.0/16",
  "dns_support": true,
  "dns_hostnames": true,
  "igw_id": "igw-0d4f19a606e2da83f",
  "igw_state": "available",
  "igw_attachments": [
    {
      "State": "available",
      "VpcId": "vpc-064578b7e6efa8f6c"
    }
  ]
}
```

Both resources remain completely untouched, fully healthy, and active in AWS Sydney.

---

## 8. Provisioning Resumption Plan (Safe Idempotency)

To ensure that resuming provisioning will never attempt to recreate or duplicate `vpc-064578b7e6efa8f6c` and `igw-0d4f19a606e2da83f`, [`scripts/provision-phase1.sh`](file:///Users/rohan/Vit-Carpool/scripts/provision-phase1.sh) will be updated with manifest-aware resumption logic:
1. It inspects `.phase1-manifest.json` on startup.
2. If `vpc.id` is present and verified in AWS with `Project=vit-carpool`, it reuses `vpc-064578b7e6efa8f6c` without issuing a duplicate `ec2:CreateVpc` call.
3. If `internet_gateway.id` is present and verified attached to the VPC, it reuses `igw-0d4f19a606e2da83f` without issuing a duplicate `ec2:CreateInternetGateway` call.
4. It smoothly resumes provisioning from Step 5 (Public Subnet creation).

---

## 9. STOP GATE & Awaiting Approval

In accordance with Step 3 instructions:
- **No live IAM changes have been applied.** The live role `VITCarpoolDeployerRole` retains its unchanged 16-statement policy.
- **No provisioning commands have been re-run.**
- **No resources have been deleted or modified.**
- **The runtime role and all other AWS configurations remain completely untouched.**

Awaiting explicit user authorization before applying the remediated policy or proceeding with provisioning.

