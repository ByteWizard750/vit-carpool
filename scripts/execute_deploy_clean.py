import sys
import os
import json
import time
import uuid
import subprocess
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cloudshell_exec import exec_in_cloudshell, get_terminal_text

NEW_API_DIGEST = "sha256:78e112c5db17c786ef21f67f80ca127002e50c2b6b5e25883594452a2463e5d8"
NEW_WEB_DIGEST = "sha256:86e89c4d1d48255a497cc3d76d9e84d8bf122bf500ba191a0378ce2a9a06f66b"

NEW_API_IMAGE = f"ghcr.io/bytewizard750/vit-carpool-api@{NEW_API_DIGEST}"
NEW_WEB_IMAGE = f"ghcr.io/bytewizard750/vit-carpool-web@{NEW_WEB_DIGEST}"

def get_ghcr_credentials():
    p = subprocess.run(['docker-credential-desktop', 'get'], input=b'https://ghcr.io\n', capture_output=True)
    if p.returncode != 0:
        p = subprocess.run(['docker-credential-desktop', 'get'], input=b'ghcr.io\n', capture_output=True)
    data = json.loads(p.stdout)
    user = data.get('Username')
    token = data.get('Secret')
    if not user or not token:
        raise ValueError("Could not retrieve GHCR credentials")
    return user, token

def build_cloudshell_python_script(run_id, user, token):
    raw_template = """
import boto3, json, time, sys, base64

REGION = "ap-southeast-2"
INSTANCE_ID = "i-05f093ca0e4468d34"

ssm = boto3.client("ssm", region_name=REGION)

print("[*] CloudShell: Fetching MIGRATION_DATABASE_URL from SSM...")
mig_param = ssm.get_parameter(Name="/vit-carpool/production/MIGRATION_DATABASE_URL", WithDecryption=True)
migration_url = mig_param["Parameter"]["Value"]
print("[✓] CloudShell: Retrieved MIGRATION_DATABASE_URL successfully.")

# Bash script to run on EC2
ec2_bash_template = '''#!/usr/bin/env bash
set -euo pipefail

echo "============================================================"
echo " VIT Carpool Production Deployment (Release 8199dcc)"
echo " Timestamp: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo " Host: $(hostname) | Arch: $(uname -m)"
echo "============================================================"

# Step 1: GHCR Login & Ensure Images
echo "[1/7] Authenticating against GHCR..."
echo "__GHCR_TOKEN__" | docker login ghcr.io -u "__GHCR_USER__" --password-stdin > /dev/null 2>&1
echo "GHCR login OK."

echo "[2/7] Pulling API and Web images..."
docker pull "__API_IMAGE__"
docker pull "__WEB_IMAGE__"

# Remove GHCR credentials immediately
docker logout ghcr.io > /dev/null 2>&1 || true
rm -rf ~/.docker/config.json /root/.docker/config.json 2>/dev/null || true
echo "Host GHCR credentials purged."

cd /opt/vit-carpool

# Step 2: Resolve failed migration marker from previous test
echo "[3/7] Resolving failed migration record in Prisma..."
docker run --rm \\
  -e "DATABASE_URL=__MIGRATION_URL__" \\
  --net vit_carpool_network \\
  "__API_IMAGE__" \\
  ./packages/db/node_modules/.bin/prisma migrate resolve --rolled-back 20261118153000_add_user_consents --schema=packages/db/prisma/schema.prisma || true

echo "[4/7] Applying Prisma migrations using carpool_migrator..."
docker run --rm \\
  -e "DATABASE_URL=__MIGRATION_URL__" \\
  --net vit_carpool_network \\
  "__API_IMAGE__" \\
  ./packages/db/node_modules/.bin/prisma migrate deploy --schema=packages/db/prisma/schema.prisma

echo "Prisma migrations deployed."

# Ensure table permissions on user_consents for application roles
echo "[*] Granting permissions on user_consents..."
docker run --rm \\
  -e "DATABASE_URL=__MIGRATION_URL__" \\
  --net vit_carpool_network \\
  "__API_IMAGE__" \\
  ./packages/db/node_modules/.bin/prisma db execute --stdin --schema=packages/db/prisma/schema.prisma << 'EOSQL'
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "user_consents" TO carpool_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "user_consents" TO app_user;
EOSQL

echo "[5/7] Verifying migration status..."
docker run --rm \\
  -e "DATABASE_URL=__MIGRATION_URL__" \\
  --net vit_carpool_network \\
  "__API_IMAGE__" \\
  ./packages/db/node_modules/.bin/prisma migrate status --schema=packages/db/prisma/schema.prisma

# Step 3: Update docker-compose.yml
echo "[6/7] Updating docker-compose.yml..."
cp docker-compose.yml docker-compose.yml.bak_release_8199dcc

sed -i 's|ghcr.io/bytewizard750/vit-carpool-api@sha256:[a-f0-9]*|__API_IMAGE__|g' docker-compose.yml
sed -i 's|ghcr.io/bytewizard750/vit-carpool-web@sha256:[a-f0-9]*|__WEB_IMAGE__|g' docker-compose.yml

echo "Updated images in docker-compose.yml:"
grep -E "image:" docker-compose.yml

# Step 4: Rolling Container Replacement (Zero Downtime)
echo "[7/7] Executing rolling container replacement..."
docker compose up -d

echo "Awaiting stabilization (25s)..."
sleep 25

echo "=== CONTAINER STATUS ==="
docker ps --format "table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}"

echo "=== LOCAL HEALTH CHECKS ==="
echo -n "API Direct Health (3000): "
curl -fsS http://127.0.0.1:3000/health && echo " [OK]"

echo -n "Web Direct Health (8080): "
curl -fsS http://127.0.0.1:8080/web-health && echo " [OK]"

echo -n "Caddy Ingress HTTP Health (80): "
curl -fsS http://127.0.0.1/health && echo " [OK]"

echo -n "CSRF Token Endpoint: "
curl -fsS http://127.0.0.1:3000/api/auth/csrf && echo " [OK]"

echo "=== VERIFYING RUNNING DIGESTS ==="
docker inspect vit_carpool_api --format 'Running API: {{.Config.Image}}'
docker inspect vit_carpool_web --format 'Running Web: {{.Config.Image}}'

echo "DEPLOYMENT_EXECUTION_COMPLETED_SUCCESSFULLY"
'''

ec2_bash = (
    ec2_bash_template
    .replace("__GHCR_TOKEN__", "__PY_GHCR_TOKEN__")
    .replace("__GHCR_USER__", "__PY_GHCR_USER__")
    .replace("__API_IMAGE__", "__PY_API_IMAGE__")
    .replace("__WEB_IMAGE__", "__PY_WEB_IMAGE__")
    .replace("__MIGRATION_URL__", migration_url)
)

b64_ec2_script = base64.b64encode(ec2_bash.encode('utf-8')).decode('ascii')
cmd = "echo " + b64_ec2_script + " | base64 -d | bash"

print("[*] CloudShell: Dispatching SSM command to EC2 instance...")
res = ssm.send_command(
    InstanceIds=[INSTANCE_ID],
    DocumentName="AWS-RunShellScript",
    Parameters={"commands": [cmd]},
    TimeoutSeconds=600
)
cmd_id = res["Command"]["CommandId"]
print(f"[✓] CloudShell: SSM CommandId {cmd_id} submitted. Polling...")

for i in range(150):
    time.sleep(4)
    inv = ssm.get_command_invocation(CommandId=cmd_id, InstanceId=INSTANCE_ID)
    status = inv["Status"]
    if status in ["Success", "Failed", "TimedOut", "Cancelled"]:
        res_data = {
            "CommandId": cmd_id,
            "Status": status,
            "ResponseCode": inv.get("ResponseCode"),
            "Stdout": inv.get("StandardOutputContent"),
            "Stderr": inv.get("StandardErrorContent")
        }
        with open("/tmp/deploy_res___RUN_ID__.json", "w") as f:
            json.dump(res_data, f)
        print("---OUTPUT_START___RUN_ID__---")
        print(json.dumps(res_data))
        print("---OUTPUT_END___RUN_ID__---")
        sys.exit(0 if status == "Success" else 1)

print("TIMEOUT", file=sys.stderr)
sys.exit(2)
"""
    return (
        raw_template
        .replace("__RUN_ID__", run_id)
        .replace("__PY_GHCR_USER__", user)
        .replace("__PY_GHCR_TOKEN__", token)
        .replace("__PY_API_IMAGE__", NEW_API_IMAGE)
        .replace("__PY_WEB_IMAGE__", NEW_WEB_IMAGE)
    )

def main():
    user, token = get_ghcr_credentials()
    run_id = uuid.uuid4().hex[:8]
    cs_script = build_cloudshell_python_script(run_id, user, token)
    
    with open(f"/tmp/cs_script_{run_id}.py", "w") as f:
        f.write(cs_script)
    
    p = subprocess.run([sys.executable, "-m", "py_compile", f"/tmp/cs_script_{run_id}.py"], capture_output=True, text=True)
    if p.returncode != 0:
        print("Python syntax error in generated script:")
        print(p.stderr)
        sys.exit(1)
    print(f"[✓] Local Python script syntax verified for run_id {run_id}.")

    b64_cs = base64.b64encode(cs_script.encode('utf-8')).decode('ascii')
    cs_exec_cmd = f"python3 -c \"import base64; exec(base64.b64decode('{b64_cs}').decode('utf-8'))\""

    print("[*] Sending execution to AWS CloudShell...")
    exec_in_cloudshell(cs_exec_cmd, wait_sec=8)

    print("[*] Monitoring CloudShell execution...")
    start_time = time.time()
    out_start = f"---OUTPUT_START_{run_id}---"
    out_end = f"---OUTPUT_END_{run_id}---"

    while time.time() - start_time < 600:
        text = get_terminal_text()
        if out_end in text:
            print("[✓] Detected completion marker in CloudShell terminal!")
            cat_cmd = f"cat /tmp/deploy_res_{run_id}.json"
            out_cat = exec_in_cloudshell(cat_cmd, wait_sec=2)
            try:
                for chunk in out_cat.split("{\n  \"CommandId\""):
                    if "\"Status\"" in chunk:
                        full_json = "{\n  \"CommandId\"" + chunk.split("}\n")[0] + "}"
                        data = json.loads(full_json)
                        print_result(data)
                        return
            except Exception as e:
                print(f"Error parsing json from cat: {e}")
            
            if out_start in text:
                part = text.split(out_start)[1].split(out_end)[0]
                data = json.loads(part.strip())
                print_result(data)
                return

        time.sleep(5)
        elapsed = int(time.time() - start_time)
        print(f"[*] Still running... ({elapsed}s elapsed)")

    raise TimeoutError("Deployment execution timed out after 10 minutes.")

def print_result(data):
    status = data.get("Status")
    print(f"\n==========================================")
    print(f"DEPLOYMENT RESULT: {status}")
    print(f"SSM CommandId: {data.get('CommandId')}")
    print(f"ResponseCode: {data.get('ResponseCode')}")
    print(f"==========================================")
    print("\n--- STDOUT ---")
    print(data.get("Stdout"))
    if data.get("Stderr"):
        print("\n--- STDERR ---")
        print(data.get("Stderr"))
    if status != "Success":
        sys.exit(1)

if __name__ == '__main__':
    main()
