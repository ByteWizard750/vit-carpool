-- =============================================================================
-- VIT Carpool: Comprehensive Database Role & Security Test Suite
-- Target: vit_carpool on Amazon RDS PostgreSQL 16
-- Covers: TLS, DDL Separation, DML Rights, Sequence Access, Auto-Grants
-- =============================================================================

-- =============================================================================
-- SECTION 1: TLS CONNECTION & CIPHER VERIFICATION
-- Run as: Any authenticated role over sslmode=verify-full
-- =============================================================================
SELECT 
    ssl_is_used() AS tls_active,
    ssl_version() AS tls_protocol,
    ssl_cipher() AS cipher_suite,
    current_user AS session_user,
    current_database() AS session_db;

-- Assert TLS is strictly active
DO $$
BEGIN
  IF NOT ssl_is_used() THEN
    RAISE EXCEPTION 'SECURITY AUDIT FAILED: TLS connection is NOT active!';
  END IF;
END
$$;

-- =============================================================================
-- SECTION 2: MIGRATOR DDL PROBE 1 (Table & Sequence Creation)
-- Run as: carpool_migrator
-- =============================================================================
CREATE TABLE IF NOT EXISTS "_audit_test_rides" (
    id SERIAL PRIMARY KEY,
    ride_uuid UUID NOT NULL DEFAULT uuid_generate_v4(),
    origin_point geography(Point, 4326),
    destination_name VARCHAR(128) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'SCHEDULED',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO "_audit_test_rides" (destination_name, origin_point)
VALUES ('VIT Chennai Main Gate', ST_SetSRID(ST_MakePoint(80.1534, 12.8406), 4326));

-- =============================================================================
-- SECTION 3: APP RUNTIME DML AUDIT ON PROBE 1 (SELECT, INSERT, UPDATE, DELETE)
-- Run as: carpool_app
-- =============================================================================
-- 3.1 Verify SELECT
SELECT id, ride_uuid, destination_name, status FROM "_audit_test_rides";

-- 3.2 Verify INSERT
INSERT INTO "_audit_test_rides" (destination_name) VALUES ('Kelambakkam Junction');

-- 3.3 Verify UPDATE
UPDATE "_audit_test_rides" SET status = 'ACTIVE' WHERE destination_name = 'Kelambakkam Junction';

-- 3.4 Verify DELETE
DELETE FROM "_audit_test_rides" WHERE destination_name = 'Kelambakkam Junction';

-- =============================================================================
-- SECTION 4: APP SEQUENCE PERMISSION AUDIT
-- Run as: carpool_app
-- =============================================================================
SELECT nextval(pg_get_serial_sequence('''_audit_test_rides''', 'id')) AS sequence_probe_val;

-- =============================================================================
-- SECTION 5: APP NEGATIVE DDL PROBES (Must Fail with Permission Denied)
-- Run as: carpool_app
-- Every probe must trigger 42501 (insufficient privilege)
-- =============================================================================
-- 5.1 Negative Probe: Cannot CREATE tables
DO $$
BEGIN
  BEGIN
    EXECUTE 'CREATE TABLE "_audit_app_illegal" (id INT)';
    RAISE EXCEPTION 'SECURITY VIOLATION: carpool_app was able to CREATE a table!';
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE NOTICE 'SUCCESS: carpool_app CREATE TABLE blocked as expected (42501).';
  END;
END
$$;

-- 5.2 Negative Probe: Cannot ALTER tables
DO $$
BEGIN
  BEGIN
    EXECUTE 'ALTER TABLE "_audit_test_rides" ADD COLUMN illegal_col VARCHAR(32)';
    RAISE EXCEPTION 'SECURITY VIOLATION: carpool_app was able to ALTER a table!';
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE NOTICE 'SUCCESS: carpool_app ALTER TABLE blocked as expected (42501).';
  END;
END
$$;

-- 5.3 Negative Probe: Cannot DROP tables
DO $$
BEGIN
  BEGIN
    EXECUTE 'DROP TABLE "_audit_test_rides"';
    RAISE EXCEPTION 'SECURITY VIOLATION: carpool_app was able to DROP a table!';
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE NOTICE 'SUCCESS: carpool_app DROP TABLE blocked as expected (42501).';
  END;
END
$$;

-- =============================================================================
-- SECTION 6: SECOND TABLE AUTOMATIC GRANT PROBE (ALTER DEFAULT PRIVILEGES AUDIT)
-- Demonstrates that when carpool_migrator creates a subsequent migration table,
-- carpool_app automatically receives SELECT, INSERT, UPDATE, DELETE without intervention.
-- =============================================================================
-- 6.1 Create Second Table as carpool_migrator
CREATE TABLE IF NOT EXISTS "_audit_test_bookings" (
    id SERIAL PRIMARY KEY,
    booking_code VARCHAR(16) NOT NULL,
    confirmed BOOLEAN NOT NULL DEFAULT false
);

-- 6.2 Test DML as carpool_app on Second Table
DO $$
BEGIN
  -- Insert as carpool_app
  INSERT INTO "_audit_test_bookings" (booking_code, confirmed) VALUES ('BOOK-101', true);
  
  -- Update as carpool_app
  UPDATE "_audit_test_bookings" SET confirmed = false WHERE booking_code = 'BOOK-101';
  
  -- Delete as carpool_app
  DELETE FROM "_audit_test_bookings" WHERE booking_code = 'BOOK-101';
  
  RAISE NOTICE 'SUCCESS: carpool_app automatically inherited DML on second migration table!';
END
$$;

-- =============================================================================
-- SECTION 7: CLEANUP TEST PROBES
-- Run as: carpool_migrator
-- =============================================================================
DROP TABLE IF EXISTS "_audit_test_bookings";
DROP TABLE IF EXISTS "_audit_test_rides";
