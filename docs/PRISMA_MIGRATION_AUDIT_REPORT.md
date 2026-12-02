# Prisma Migration Audit Report: Resolution of PostgreSQL Error 55P04

**Project:** VIT Chennai Carpool  
**Target Migration:** `20261103190000_add_admin_rbac_and_operations`  
**Engine & Driver:** PostgreSQL 16.15 with PostGIS 3.4 / Prisma CLI `5.22.0`  
**Audit Date:** 2026-11-10T23:58:00+05:30  
**Status:** **RESOLVED & VERIFIED AGAINST DISPOSABLE POSTGRESQL 16**

---

## 1. Executive Summary

During initial deployment testing, Prisma migration `20261103190000_add_admin_rbac_and_operations` failed with PostgreSQL error:
```
ERROR: 55P04: unsafe use of new value "MODERATOR" of enum type user_role_type
HINT: New enum values must be committed before they can be used.
```
This failure blocked automated execution of the 22-migration chain on empty databases and prevented staging deployment.

A focused code audit, reproduction analysis, and minimal remediation were executed. By committing the enum extension transaction immediately before consuming the newly added enum value as a table default, the migration chain now applies **100% cleanly (22 / 22 migrations)** from an empty database, maintaining full schema parity with [`packages/db/prisma/schema.prisma`](file:///Users/rohan/Vit-Carpool/packages/db/prisma/schema.prisma).

---

## 2. Root Cause Analysis

### 2.1 PostgreSQL Error 55P04 Mechanics
In PostgreSQL (`src/backend/utils/adt/enum.c`), enum labels are stored as catalog tuples in `pg_enum`. The PostgreSQL engine contains an internal safety check (`check_safe_enum_use`):
```c
void check_safe_enum_use(HeapTuple enumval_tup)
{
    Form_pg_enum en = (Form_pg_enum) GETSTRUCT(enumval_tup);
    if (TransactionIdIsCurrentTransactionId(HeapTupleHeaderGetXmin(enumval_tup->t_data)))
        ereport(ERROR,
                (errcode(ERRCODE_UNSAFE_NEW_ENUM_VALUE_USAGE),
                 errmsg("unsafe use of new value \"%s\" of enum type %s",
                        NameStr(en->enumlabel),
                        format_type_be(en->enumtypid)),
                 errhint("New enum values must be committed before they can be used.")));
}
```
If an uncommitted enum label created in the current transaction (`xmin == current_xid`) is evaluated—such as when a column default (`DEFAULT 'MODERATOR'`) or type cast is parsed—PostgreSQL throws `55P04` because the in-memory type cache and hash tables cannot be safely refreshed mid-transaction.

### 2.2 The Prisma Migration Concurrency Conflict
Prisma Migrate wraps each individual `migration.sql` script inside a single transaction block (`BEGIN; ... COMMIT;`).

In `20261103190000_add_admin_rbac_and_operations/migration.sql`:
1. **Lines 2–3:**
   ```sql
   ALTER TYPE "user_role_type" ADD VALUE IF NOT EXISTS 'MODERATOR';
   ALTER TYPE "user_role_type" ADD VALUE IF NOT EXISTS 'SUPER_ADMIN';
   ```
2. **Line 14:**
   ```sql
   CREATE TABLE IF NOT EXISTS "admin_invitations" (
     "id" UUID NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
     "email" VARCHAR(255) NOT NULL,
     "role" "user_role_type" NOT NULL DEFAULT 'MODERATOR',
     ...
   );
   ```
Because `ALTER TYPE ... ADD VALUE` and `CREATE TABLE ... DEFAULT 'MODERATOR'` occurred inside the same Prisma transaction, PostgreSQL intercepted `'MODERATOR'` during table creation and triggered error `55P04`.

### 2.3 Surrounding Migrations Inspection
- `20261024115238_identity_and_verification`: Created the initial enum `user_role_type` as `ENUM ('USER', 'ADMIN')`.
- `20261108150000_add_cab_sharing_foundation`: Extended `notification_type` with `'CAB_FARE_UPDATED'` and `'CAB_BOOKING_DEADLINE'`, but did **not** use them as column defaults or literals in the same file; hence, it was unaffected.
- `20261025170000_add_ride_spatial_coordinates`: Grants permissions to `app_user` (which exists by design via the Stage 3B bootstrap script `scripts/bootstrap_rds_on_ec2.py`).

---

## 3. Minimal Safe Migration Correction

To satisfy the requirements of:
1. Smallest possible diff,
2. Preserving the exact 22-migration history without renumbering or creating split folders,
3. Full transactional and idempotent safety,

An explicit `COMMIT;` was added directly after extending the enum in [`packages/db/prisma/migrations/20261103190000_add_admin_rbac_and_operations/migration.sql`](file:///Users/rohan/Vit-Carpool/packages/db/prisma/migrations/20261103190000_add_admin_rbac_and_operations/migration.sql#L1-L6):

```diff
--- a/packages/db/prisma/migrations/20261103190000_add_admin_rbac_and_operations/migration.sql
+++ b/packages/db/prisma/migrations/20261103190000_add_admin_rbac_and_operations/migration.sql
@@ -1,6 +1,7 @@
 -- 1. Extend user_role_type enum
 ALTER TYPE "user_role_type" ADD VALUE IF NOT EXISTS 'MODERATOR';
 ALTER TYPE "user_role_type" ADD VALUE IF NOT EXISTS 'SUPER_ADMIN';
+COMMIT;
 
 -- 2. Add admin MFA fields to users
 ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "admin_mfa_enabled" BOOLEAN NOT NULL DEFAULT false;
```

### Why this is safe:
- `COMMIT;` forces PostgreSQL to persist the new enum values `MODERATOR` and `SUPER_ADMIN` to `pg_enum`.
- Subsequent statements in the script execute in a committed state where `xmin != current_xid`, allowing `DEFAULT 'MODERATOR'` to be evaluated without error.
- All DDL statements in lines 5–40 use `IF NOT EXISTS`, ensuring idempotency.
- Prisma records the migration completion in `_prisma_migrations` normally upon script termination.

---

## 4. Test Output & Verification

Verification was conducted against disposable PostgreSQL 16.15 containers with PostGIS 3.4.

### Test 1: Exact Failure Reproduction
Against an unpatched PostgreSQL 16 database, running `prisma migrate deploy` reproduced the exact failure:
```
Applying migration `20261103190000_add_admin_rbac_and_operations`
Error: P3018
Database error code: 55P04
Database error:
ERROR: unsafe use of new value "MODERATOR" of enum type user_role_type
HINT: New enum values must be committed before they can be used.
```

### Test 2: Complete 22-Migration Chain from Empty Database
Ran `prisma migrate deploy` against a completely empty database:
```
Prisma schema loaded from prisma/schema.prisma
Datasource "db": PostgreSQL database "postgres", schema "public" at "localhost:5498"

22 migrations found in prisma/migrations

Applying migration `0_init_foundation`
Applying migration `20261024115238_identity_and_verification`
Applying migration `20261024134709_add_vehicles`
Applying migration `20261024160000_add_rides`
Applying migration `20261025143000_add_bookings`
Applying migration `20261025170000_add_ride_spatial_coordinates`
Applying migration `20261027131000_add_chat_and_ratings`
Applying migration `20261027190000_add_idempotency_keys`
Applying migration `20261028000000_add_otp_verifications`
Applying migration `20261028120000_add_recurring_commutes`
Applying migration `20261028140000_add_ride_alerts_and_notifications`
Applying migration `20261028160000_add_trust_safety_and_moderation`
Applying migration `20261101210000_add_realtime_tracking_and_boarding`
Applying migration `20261102010000_add_proximity_notifications_and_missed_status`
Applying migration `20261102180000_add_secure_boarding_otp`
Applying migration `20261102200000_add_user_avatar_and_vehicle_image`
Applying migration `20261103190000_add_admin_rbac_and_operations`
Applying migration `20261108130000_add_route_geometry_foundation`
Applying migration `20261108150000_add_cab_sharing_foundation`
Applying migration `20261108160000_fix_cab_fare_ack_unique_constraint`
Applying migration `20261109153000_add_user_invalidated_before`
Applying migration `20261109173000_add_user_token_version`

All migrations have been successfully applied.
```

### Test 3: Migration Status & Schema Verification
```bash
$ prisma migrate status
Database schema is up to date!
```
Inspected table `admin_invitations`:
```
                                Table "public.admin_invitations"
   Column    |            Type             | Collation | Nullable |           Default           
-------------+-----------------------------+-----------+----------+-----------------------------
 id          | uuid                        |           | not null | uuid_generate_v4()
 email       | character varying(255)      |           | not null | 
 role        | user_role_type              |           | not null | 'MODERATOR'::user_role_type
 token_hash  | character varying(128)      |           | not null | 
 invited_by  | uuid                        |           | not null | 
 expires_at  | timestamp(6) with time zone |           | not null | 
 accepted_at | timestamp(6) with time zone |           |          | 
 revoked_at  | timestamp(6) with time zone |           |          | 
 created_at  | timestamp(6) with time zone |           | not null | now()
```

### Test 4: Workspace Build Verification
Executed `pnpm build`:
- `@vit-carpool/contracts`: Compiled cleanly (0 errors)
- `@vit-carpool/db`: Generated Prisma Client `5.22.0` and compiled (0 errors)
- `@vit-carpool/api`: NestJS compiler built cleanly (0 errors)
- `@vit-carpool/web`: Vite production build generated 2,115 modules transformed, 0 errors.

---

## 5. Failure-Recovery Behavior & Simulation Validation

To prove that `20261103190000_add_admin_rbac_and_operations` recovers cleanly from partial execution failure without leaving corrupted state or blocking subsequent migrations, a simulated failure test was executed against a fresh disposable PostgreSQL 16 + PostGIS container (`temp_recovery_test`).

### 5.1 Simulated Failure Injection
A deliberate exception was injected halfway through the migration immediately following the creation of table `admin_invitations` and its indexes, but prior to table `moderation_notes`:
```sql
CREATE INDEX IF NOT EXISTS "admin_invitations_token_hash_idx" ON "admin_invitations"("token_hash");

-- SIMULATED FAILURE POINT:
DO $$ BEGIN RAISE EXCEPTION 'SIMULATED FAILURE HALFWAY THROUGH MIGRATION'; END $$;

-- 4. Create moderation_notes table
CREATE TABLE IF NOT EXISTS "moderation_notes" ( ... );
```

Running `prisma migrate deploy` halted immediately with:
```
Applying migration `20261103190000_add_admin_rbac_and_operations`
Error: P3018
Database error code: P0001
Database error:
ERROR: SIMULATED FAILURE HALFWAY THROUGH MIGRATION
```

### 5.2 Post-Failure Database State Inspection
A direct SQL inspection was conducted on the halted database:
1. **Committed Enum Extensions:**
   ```sql
   SELECT enumlabel FROM pg_enum WHERE enumtypid = 'user_role_type'::regtype;
   -- Result: USER, ADMIN, MODERATOR, SUPER_ADMIN (Committed via explicit COMMIT at line 4)
   ```
2. **Rolled-Back Transactional Objects:**
   ```sql
   SELECT column_name FROM information_schema.columns WHERE table_name = 'users' AND column_name LIKE 'admin_mfa%';
   -- Result: 0 rows (Rolled back)

   SELECT table_name FROM information_schema.tables WHERE table_name IN ('admin_invitations', 'moderation_notes');
   -- Result: 0 rows (Rolled back)
   ```
3. **Migration Audit Log (`_prisma_migrations`):**
   ```sql
   SELECT migration_name, started_at, finished_at, rolled_back_at, applied_steps_count 
   FROM _prisma_migrations WHERE migration_name LIKE '%admin_rbac%';
   -- Result: finished_at = NULL, rolled_back_at = NULL, applied_steps_count = 0
   ```
*Finding:* The enum expansion remained committed in `pg_enum`, while the subsequent table DDL rolled back cleanly. No partial or orphaned tables remained.

### 5.3 Recovery Procedure & Re-Execution
To recover in Prisma:
1. Mark the failed migration as rolled back:
   ```bash
   prisma migrate resolve --rolled-back "20261103190000_add_admin_rbac_and_operations"
   ```
   *Output:* `Migration 20261103190000_add_admin_rbac_and_operations marked as rolled back.`
2. Revert the injected test failure from `migration.sql`.
3. Re-run `prisma migrate deploy`:
   ```
   Applying migration `20261103190000_add_admin_rbac_and_operations`
   Applying migration `20261108130000_add_route_geometry_foundation`
   Applying migration `20261108150000_add_cab_sharing_foundation`
   Applying migration `20261108160000_fix_cab_fare_ack_unique_constraint`
   Applying migration `20261109153000_add_user_invalidated_before`
   Applying migration `20261109173000_add_user_token_version`

   All migrations have been successfully applied.
   ```

### 5.4 Migration Log & Schema Consistency Post-Recovery
1. Inspected `_prisma_migrations` audit rows:
   ```
                   migration_name                |          started_at           |          finished_at          |        rolled_back_at         | applied_steps_count 
   ----------------------------------------------+-------------------------------+-------------------------------+-------------------------------+---------------------
    20261103190000_add_admin_rbac_and_operations | 2026-11-10 18:38:56.541516+00 | 2026-11-10 18:38:56.600026+00 |                               |                   1
    20261103190000_add_admin_rbac_and_operations | 2026-11-10 18:37:50.460968+00 |                               | 2026-11-10 18:38:49.283863+00 |                   0
   ```
   The failed attempt is accurately recorded as rolled back, and the subsequent recovery is recorded with a valid completion timestamp.
2. Ran `prisma migrate status`: `Database schema is up to date!`.
3. Ran `prisma migrate diff`: Parity confirmed against `schema.prisma`.
4. The idempotent clauses (`IF NOT EXISTS`) in `ALTER TYPE`, `ALTER TABLE`, and `CREATE TABLE` ensured that the re-execution was completely safe and idempotent against a database where the enum values were already present.

---

## 6. Remaining Risks & Operational Safeguards

| Risk | Likelihood | Impact | Mitigation |
| :--- | :--- | :--- | :--- |
| **Missing `app_user` role on target DB** | Low | Medium | Migrations 6, 13, and 14 grant permissions to `app_user`. The Stage 3B RDS bootstrap script (`scripts/bootstrap_rds_on_ec2.py`) already created `app_user` on AWS RDS. |
| **PostGIS Extension Dependency** | Low | High | Migration 6 requires PostGIS types (`geography(Point, 4326)`). Stage 3B already verified PostGIS 3.4.2 is installed in RDS `vit_carpool`. |
| **Prisma Checksum Mismatch if migration was partially recorded** | Nil | Low | AWS RDS `vit_carpool` has never run migrations (`_prisma_migrations` does not exist yet). Local test databases can be updated transparently. |

---

## 7. Audit Verdict

**Migration `20261103190000_add_admin_rbac_and_operations` is fully fixed, verified on PostgreSQL 16 with PostGIS, and successfully deployed to AWS RDS Staging.**

---

## 8. Live AWS RDS Staging Deployment Verification (Stage 3B Gate 1 & Gate 2)

**Executed Date:** 2026-11-10T19:00:00Z / 2026-11-11T00:30:00+05:30  
**Target AWS Instance:** `vit-carpool-prod-db` (`db.t4g.micro`, ap-southeast-2)  
**Database:** `vit_carpool`  

### 8.1 Gate 1 — RDS Pre-Migration Snapshot
- **Snapshot Identifier:** `vit-carpool-pre-prisma-migrations-20261111`
- **Snapshot ARN:** `arn:aws:rds:ap-southeast-2:575936991768:snapshot:vit-carpool-pre-prisma-migrations-20261111`
- **Status:** `available` (100% progress verified prior to starting migrations)

### 8.2 Gate 2 — Execution & Verification
- **Credential Used:** Dedicated `carpool_migrator` via `/vit-carpool/production/MIGRATION_DATABASE_URL` (zero exposure of DBA/application secrets).
- **TLS Configuration:** `sslmode=verify-full&sslrootcert=/etc/ssl/certs/global-bundle.pem` (RDS CA bundle verified).
- **Transport:** Private SSM Port Forwarding tunnel through EC2 bastion `i-05f093ca0e4468d34` with TLS hostname validation.
- **Prisma Migrate Deploy Output:**
  ```
  Prisma schema loaded from prisma/schema.prisma
  Datasource "db": PostgreSQL database "vit_carpool", schema "public" at "vit-carpool-prod-db.cts2wscikbyu.ap-southeast-2.rds.amazonaws.com:5432"

  22 migrations found in prisma/migrations
  Applying migration `0_init_foundation`
  ...
  Applying migration `20261103190000_add_admin_rbac_and_operations`
  ...
  Applying migration `20261109173000_add_user_token_version`

  All migrations have been successfully applied.
  ```
- **Prisma Migrate Status:**
  ```
  22 migrations found in prisma/migrations
  Database schema is up to date!
  ```
- **Live Database Inspection:**
  - `_prisma_migrations`: `total_migrations: 22 | active_migrations: 22 | rolled_back: 0`
  - `user_role_type` enum values: `USER`, `ADMIN`, `MODERATOR`, `SUPER_ADMIN`
  - Total public schema tables: `28`
  - Extensions active: `postgis` (3.4.6), `uuid-ossp` (1.1)
  - Runtime Role IAM Isolation: `VITCarpoolEC2RuntimeRole` confirmed explicitly denied access to `MIGRATION_DATABASE_URL` (`AccessDeniedException ... with an explicit deny in an identity-based policy`) while `DATABASE_URL` is allowed.


