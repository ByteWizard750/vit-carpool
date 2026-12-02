-- =============================================================================
-- VIT Carpool: Production RDS PostgreSQL Foundation & Role Scoping
-- Run as: carpool_admin (RDS Master User)
-- Database: vit_carpool
-- =============================================================================

-- 1. Enable Required PostgreSQL Extensions (Master DBA)
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "postgis";
CREATE EXTENSION IF NOT EXISTS "sslinfo";

-- 2. Create carpool_migrator (Dedicated for Prisma migrations & DDL)
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'carpool_migrator') THEN
    CREATE USER carpool_migrator WITH ENCRYPTED PASSWORD 'MIGRATOR_PASSWORD_PLACEHOLDER';
  ELSE
    ALTER USER carpool_migrator WITH ENCRYPTED PASSWORD 'MIGRATOR_PASSWORD_PLACEHOLDER';
  END IF;
END
$$;

-- 3. Create carpool_app (Dedicated for NestJS runtime queries & DML only)
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'carpool_app') THEN
    CREATE USER carpool_app WITH ENCRYPTED PASSWORD 'APP_PASSWORD_PLACEHOLDER';
  ELSE
    ALTER USER carpool_app WITH ENCRYPTED PASSWORD 'APP_PASSWORD_PLACEHOLDER';
  END IF;

  -- Backwards-compatibility alias for legacy migrations (e.g. 20261025170000, 20261101210000)
  -- that include hardcoded grants to 'app_user'.
  -- In PostgreSQL: GRANT group_role TO member_user allows member_user to inherit privileges of group_role.
  -- Since legacy migrations grant table permissions TO app_user, carpool_app MUST be granted membership
  -- IN app_user: GRANT app_user TO carpool_app;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user NOLOGIN;
  END IF;
  GRANT app_user TO carpool_app;
  ALTER USER carpool_app INHERIT;
END
$$;

-- 4. Database-level connection rights
GRANT CONNECT ON DATABASE vit_carpool TO carpool_migrator;
GRANT CONNECT ON DATABASE vit_carpool TO carpool_app;

-- 5. Schema permissions:
-- carpool_migrator receives full DDL rights on schema public
GRANT USAGE, CREATE ON SCHEMA public TO carpool_migrator;

-- carpool_app receives USAGE only (EXPLICITLY NO CREATE!)
GRANT USAGE ON SCHEMA public TO carpool_app;
REVOKE CREATE ON SCHEMA public FROM carpool_app;

-- 6. Grants on existing tables, sequences, routines
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO carpool_migrator;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO carpool_migrator;
GRANT ALL PRIVILEGES ON ALL ROUTINES IN SCHEMA public TO carpool_migrator;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO carpool_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO carpool_app;

-- 7. Configure Default Privileges for Objects Created by carpool_admin
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON TABLES TO carpool_migrator;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON SEQUENCES TO carpool_migrator;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO carpool_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO carpool_app;

-- 8. Configure Default Privileges for Objects Created by carpool_migrator
-- PostgreSQL requirement: To alter default privileges for another role, the current user
-- must be a member of that role. We grant temporary membership, apply default privileges,
-- and ensure membership is unconditionally revoked even if an error occurs.
DO $$
BEGIN
  GRANT carpool_migrator TO carpool_admin;
  BEGIN
    ALTER DEFAULT PRIVILEGES FOR ROLE carpool_migrator IN SCHEMA public 
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO carpool_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE carpool_migrator IN SCHEMA public 
        GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO carpool_app;
  EXCEPTION WHEN OTHERS THEN
    REVOKE carpool_migrator FROM carpool_admin;
    RAISE EXCEPTION 'Failed to configure default privileges for carpool_migrator: %', SQLERRM;
  END;
  REVOKE carpool_migrator FROM carpool_admin;
END
$$;

-- 9. Explicitly ensure non-administrative privilege scoping
ALTER USER carpool_migrator WITH NOCREATEDB NOCREATEROLE NOINHERIT;
ALTER USER carpool_app WITH NOCREATEDB NOCREATEROLE INHERIT;
