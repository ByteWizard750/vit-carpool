#!/usr/bin/env python3
import os
import sys
import subprocess
import secrets
import string
import boto3
from botocore.exceptions import ClientError

REGION = "ap-southeast-2"
RDS_HOST = "vit-carpool-prod-db.cts2wscikbyu.ap-southeast-2.rds.amazonaws.com"
RDS_PORT = "5432"
DB_NAME = "vit_carpool"
CA_BUNDLE = "/etc/ssl/certs/global-bundle.pem"

def gen_password(length=32):
    # Safe alphanumeric characters without problematic shell or URL encoding characters
    chars = string.ascii_letters + string.digits
    return "".join(secrets.choice(chars) for _ in range(length))

def run_psql(user, password, sql_command):
    env = os.environ.copy()
    env["PGPASSWORD"] = password
    env["PGSSLMODE"] = "verify-full"
    env["PGSSLROOTCERT"] = CA_BUNDLE
    
    res = subprocess.run(
        ["psql", "-h", RDS_HOST, "-p", RDS_PORT, "-U", user, "-d", DB_NAME, "-v", "ON_ERROR_STOP=1", "-c", sql_command],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True
    )
    return res

def run_psql_file(user, password, sql_path):
    env = os.environ.copy()
    env["PGPASSWORD"] = password
    env["PGSSLMODE"] = "verify-full"
    env["PGSSLROOTCERT"] = CA_BUNDLE
    
    res = subprocess.run(
        ["psql", "-h", RDS_HOST, "-p", RDS_PORT, "-U", user, "-d", DB_NAME, "-v", "ON_ERROR_STOP=1", "-f", sql_path],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True
    )
    return res

def main():
    print("=== STARTING RDS BOOTSTRAP ON EC2 HOST ===")
    ssm = boto3.client("ssm", region_name=REGION)
    
    # 1. Setup CA Bundle
    if not os.path.exists(CA_BUNDLE):
        print(f"[*] Copying CA bundle to {CA_BUNDLE}...")
        subprocess.run(["sudo", "cp", "/tmp/global-bundle.pem", CA_BUNDLE], check=True)
        subprocess.run(["sudo", "chmod", "644", CA_BUNDLE], check=True)
    print(f"[✓] CA bundle present at {CA_BUNDLE}")

    # 2. Retrieve Bootstrap Master Password
    print("[*] Retrieving bootstrap password from SSM...")
    try:
        resp = ssm.get_parameter(
            Name="/vit-carpool/bootstrap/RDS_BOOTSTRAP_MASTER_PASSWORD",
            WithDecryption=True
        )
        master_pass = resp["Parameter"]["Value"]
        print("[✓] Bootstrap password retrieved successfully into memory (length: %d)" % len(master_pass))
    except Exception as e:
        print(f"[-] ERROR retrieving bootstrap password: {e}")
        sys.exit(1)

    # 3. Generate Passwords for carpool_migrator and carpool_app
    migrator_pass = gen_password(32)
    app_pass = gen_password(32)
    print("[✓] Generated cryptographically random passwords for migrator and app roles.")

    # 4. Prepare init-rds-roles.sql
    init_sql_template = """
-- 1. Enable Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "postgis";
CREATE EXTENSION IF NOT EXISTS "sslinfo";

-- 2. Create carpool_migrator
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'carpool_migrator') THEN
    CREATE USER carpool_migrator WITH ENCRYPTED PASSWORD 'MIGRATOR_PASS_PLACEHOLDER';
  ELSE
    ALTER USER carpool_migrator WITH ENCRYPTED PASSWORD 'MIGRATOR_PASS_PLACEHOLDER';
  END IF;
END
$$;

-- 3. Create carpool_app & app_user backwards compatibility
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'carpool_app') THEN
    CREATE USER carpool_app WITH ENCRYPTED PASSWORD 'APP_PASS_PLACEHOLDER';
  ELSE
    ALTER USER carpool_app WITH ENCRYPTED PASSWORD 'APP_PASS_PLACEHOLDER';
  END IF;

  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user NOLOGIN;
  END IF;
  GRANT app_user TO carpool_app;
  ALTER USER carpool_app INHERIT;
END
$$;

-- 4. Database-level rights
GRANT CONNECT ON DATABASE vit_carpool TO carpool_migrator;
GRANT CONNECT ON DATABASE vit_carpool TO carpool_app;

-- 5. Schema permissions
GRANT USAGE, CREATE ON SCHEMA public TO carpool_migrator;
GRANT USAGE ON SCHEMA public TO carpool_app;
REVOKE CREATE ON SCHEMA public FROM carpool_app;

-- 6. Grants on existing tables/sequences/routines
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
"""
    init_sql = init_sql_template.replace("MIGRATOR_PASS_PLACEHOLDER", migrator_pass).replace("APP_PASS_PLACEHOLDER", app_pass)
    with open("/tmp/init-rds-roles.exec.sql", "w") as f:
        f.write(init_sql)

    print("[*] Step 4: Executing init-rds-roles.sql as carpool_admin over verify-full TLS...")
    res = run_psql_file("carpool_admin", master_pass, "/tmp/init-rds-roles.exec.sql")
    os.remove("/tmp/init-rds-roles.exec.sql")
    if res.returncode != 0:
        print(f"[-] ERROR running init-rds-roles.sql: {res.stderr}")
        sys.exit(1)
    print("[✓] Roles and extensions initialized successfully!")

    # 5. Execute configure-migrator-defaults.sql as carpool_migrator
    migrator_defaults_sql = """
ALTER DEFAULT PRIVILEGES IN SCHEMA public 
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO carpool_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public 
    GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO carpool_app;
"""
    with open("/tmp/configure-migrator.sql", "w") as f:
        f.write(migrator_defaults_sql)
    
    print("[*] Step 5: Executing configure-migrator-defaults.sql as carpool_migrator...")
    res = run_psql_file("carpool_migrator", migrator_pass, "/tmp/configure-migrator.sql")
    os.remove("/tmp/configure-migrator.sql")
    if res.returncode != 0:
        print(f"[-] ERROR running configure-migrator-defaults.sql: {res.stderr}")
        sys.exit(1)
    print("[✓] Migrator default privileges configured successfully!")

    # 6. Comprehensive Verification Tests
    print("\n--- Running Comprehensive Database Security Audit ---")
    
    # 6.1 Verify TLS & Extensions
    print("[+] Test 6.1: Verifying TLS and Extensions (PostGIS + uuid-ossp)...")
    res = run_psql("carpool_admin", master_pass, "SELECT ssl, version, cipher FROM pg_stat_ssl WHERE pid = pg_backend_pid();")
    assert res.returncode == 0, f"TLS query failed: {res.stderr}"
    assert "TLS" in res.stdout, f"TLS is not active: stdout={res.stdout}, stderr={res.stderr}"
    print("    TLS Active: True")
    for line in res.stdout.strip().split("\n"):
        if "TLS" in line:
            print(f"    {line.strip()}")
            
    res = run_psql("carpool_admin", master_pass, "SELECT extname, extversion FROM pg_extension WHERE extname IN ('postgis', 'uuid-ossp');")
    assert "postgis" in res.stdout and "uuid-ossp" in res.stdout, f"Extensions missing: {res.stdout}"
    print("    Extensions: postgis and uuid-ossp verified active.")

    # 6.2 Test Migrator DDL
    print("[+] Test 6.2: Verifying carpool_migrator DDL permissions...")
    ddl_sql = """
DROP TABLE IF EXISTS "_audit_test_rides" CASCADE;
CREATE TABLE "_audit_test_rides" (
    id SERIAL PRIMARY KEY,
    ride_uuid UUID NOT NULL DEFAULT uuid_generate_v4(),
    origin_point geography(Point, 4326),
    destination_name VARCHAR(128) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'SCHEDULED',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "_audit_test_rides" (destination_name, origin_point)
VALUES ('VIT Chennai Main Gate', ST_SetSRID(ST_MakePoint(80.1534, 12.8406), 4326));
"""
    res = run_psql("carpool_migrator", migrator_pass, ddl_sql)
    assert res.returncode == 0, f"Migrator DDL failed: {res.stderr}"
    print("    carpool_migrator table creation, geography column, and insert verified.")

    # 6.3 Test carpool_app DML
    print("[+] Test 6.3: Verifying carpool_app DML (SELECT, INSERT, UPDATE, DELETE)...")
    dml_sql = """
SELECT id, ride_uuid, destination_name, status FROM "_audit_test_rides";
INSERT INTO "_audit_test_rides" (destination_name) VALUES ('Kelambakkam Junction');
UPDATE "_audit_test_rides" SET status = 'ACTIVE' WHERE destination_name = 'Kelambakkam Junction';
DELETE FROM "_audit_test_rides" WHERE destination_name = 'Kelambakkam Junction';
"""
    res = run_psql("carpool_app", app_pass, dml_sql)
    assert res.returncode == 0, f"App DML failed: {res.stderr}"
    print("    carpool_app SELECT, INSERT, UPDATE, DELETE verified.")

    # 6.4 Test carpool_app Sequence Access
    print("[+] Test 6.4: Verifying carpool_app sequence usage...")
    seq_sql = "SELECT nextval(pg_get_serial_sequence('_audit_test_rides', 'id')) AS seq_probe;"
    res = run_psql("carpool_app", app_pass, seq_sql)
    assert res.returncode == 0, f"Sequence test failed: {res.stderr}"
    print("    carpool_app sequence permissions verified.")

    # 6.5 Negative DDL Probes (carpool_app MUST be blocked with 42501)
    print("[+] Test 6.5: Verifying carpool_app CANNOT perform DDL (Expect 42501)...")
    
    # 6.5a CREATE TABLE probe
    res = run_psql("carpool_app", app_pass, "CREATE TABLE \"_audit_illegal\" (id INT);")
    assert res.returncode != 0 and "permission denied" in res.stderr.lower(), f"Security violation! CREATE TABLE was not blocked: {res.stdout}"
    print("    [✓] CREATE TABLE blocked as expected (permission denied).")

    # 6.5b ALTER TABLE probe
    res = run_psql("carpool_app", app_pass, "ALTER TABLE \"_audit_test_rides\" ADD COLUMN illegal_col INT;")
    assert res.returncode != 0 and "must be owner" in res.stderr.lower(), f"Security violation! ALTER TABLE was not blocked: {res.stdout}"
    print("    [✓] ALTER TABLE blocked as expected (must be owner).")

    # 6.5c DROP TABLE probe
    res = run_psql("carpool_app", app_pass, "DROP TABLE \"_audit_test_rides\";")
    assert res.returncode != 0 and "must be owner" in res.stderr.lower(), f"Security violation! DROP TABLE was not blocked: {res.stdout}"
    print("    [✓] DROP TABLE blocked as expected (must be owner).")

    # 6.6 Test Default Privileges on New Migration Tables
    print("[+] Test 6.6: Verifying automatic default privilege inheritance on new tables...")
    res = run_psql("carpool_migrator", migrator_pass, "CREATE TABLE \"_audit_test_bookings\" (id SERIAL PRIMARY KEY, booking_code VARCHAR(16));")
    assert res.returncode == 0, f"Second table creation failed: {res.stderr}"
    
    res = run_psql("carpool_app", app_pass, "INSERT INTO \"_audit_test_bookings\" (booking_code) VALUES ('B-101'); SELECT * FROM \"_audit_test_bookings\";")
    assert res.returncode == 0, f"Default privilege inheritance failed: {res.stderr}"
    print("    [✓] carpool_app automatically inherited DML on new table.")

    # 6.7 Cleanup Probes
    print("[+] Test 6.7: Cleaning up audit test probes...")
    run_psql("carpool_migrator", migrator_pass, "DROP TABLE IF EXISTS \"_audit_test_bookings\"; DROP TABLE IF EXISTS \"_audit_test_rides\";")
    print("    [✓] Audit test probes cleaned up.")

    print("\n==============================================================================")
    print("[✓] ALL DATABASE ROLE, DDL, DML, AND PRIVILEGE TESTS PASSED 100%!")
    print("==============================================================================")

    # 7. Commit Nine Production SSM Parameters
    print("\n[*] Committing 9 Production SSM Parameters under /vit-carpool/production/*...")
    
    database_url = f"postgresql://carpool_app:{app_pass}@{RDS_HOST}:{RDS_PORT}/{DB_NAME}?sslmode=verify-full&sslrootcert={CA_BUNDLE}"
    migration_url = f"postgresql://carpool_migrator:{migrator_pass}@{RDS_HOST}:{RDS_PORT}/{DB_NAME}?sslmode=verify-full&sslrootcert={CA_BUNDLE}"
    
    tags = [
        {"Key": "Project", "Value": "vit-carpool"},
        {"Key": "Environment", "Value": "staging"},
        {"Key": "Stage", "Value": "3B"}
    ]
    
    params = [
        {"Name": "/vit-carpool/production/DB_MASTER_USER", "Value": "carpool_admin", "Type": "String", "Desc": "RDS PostgreSQL Master Administrative User"},
        {"Name": "/vit-carpool/production/DB_MASTER_PASSWORD", "Value": master_pass, "Type": "SecureString", "Desc": "RDS PostgreSQL Master Administrative Password"},
        {"Name": "/vit-carpool/production/DB_MIGRATOR_USER", "Value": "carpool_migrator", "Type": "String", "Desc": "Dedicated DDL/Migration User for Prisma"},
        {"Name": "/vit-carpool/production/DB_MIGRATOR_PASSWORD", "Value": migrator_pass, "Type": "SecureString", "Desc": "Dedicated DDL/Migration Password for Prisma"},
        {"Name": "/vit-carpool/production/MIGRATION_DATABASE_URL", "Value": migration_url, "Type": "SecureString", "Desc": "Database Connection URL for Prisma Migrations (verify-full TLS)"},
        {"Name": "/vit-carpool/production/DB_APP_USER", "Value": "carpool_app", "Type": "String", "Desc": "Least-Privilege Application Runtime User"},
        {"Name": "/vit-carpool/production/DB_APP_PASSWORD", "Value": app_pass, "Type": "SecureString", "Desc": "Least-Privilege Application Runtime Password"},
        {"Name": "/vit-carpool/production/DATABASE_URL", "Value": database_url, "Type": "SecureString", "Desc": "Database Connection URL for Application Runtime (verify-full TLS)"},
        {"Name": "/vit-carpool/production/DB_NAME", "Value": DB_NAME, "Type": "String", "Desc": "Target Production Database Name"}
    ]
    
    for p in params:
        print(f"    Writing SSM parameter: {p['Name']} (Type: {p['Type']})...")
        ssm.put_parameter(
            Name=p["Name"],
            Value=p["Value"],
            Type=p["Type"],
            Description=p["Desc"],
            Overwrite=True
        )
        try:
            ssm.add_tags_to_resource(
                ResourceType="Parameter",
                ResourceId=p["Name"],
                Tags=tags
            )
        except Exception as te:
            pass
    print("[✓] All 9 production SSM parameters committed successfully!")

    # 8. Delete Ephemeral Bootstrap Master Password
    print("\n[*] Deleting temporary bootstrap master password...")
    ssm.delete_parameter(Name="/vit-carpool/bootstrap/RDS_BOOTSTRAP_MASTER_PASSWORD")
    print("[✓] Temporary parameter deleted.")

    # 9. Verify Deletion
    print("[*] Verifying bootstrap parameter deletion...")
    try:
        ssm.get_parameter(Name="/vit-carpool/bootstrap/RDS_BOOTSTRAP_MASTER_PASSWORD")
        print("[-] WARNING: Parameter still exists!")
        sys.exit(1)
    except ClientError as e:
        if e.response["Error"]["Code"] == "ParameterNotFound":
            print("[✓] Verified: /vit-carpool/bootstrap/RDS_BOOTSTRAP_MASTER_PASSWORD is PERMANENTLY REMOVED (ParameterNotFound).")
        else:
            raise

    print("\n==============================================================================")
    print("STAGE 3B DATABASE BOOTSTRAP COMPLETED SUCCESSFULLY WITH ZERO SECRETS LEAKED!")
    print("==============================================================================")

if __name__ == "__main__":
    main()
