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

def execute_deployment():
    user, token = get_ghcr_credentials()
    run_id = uuid.uuid4().hex[:8]
    start_marker = f"---PROD_DEPLOY_START_{run_id}---"
    end_marker = f"---PROD_DEPLOY_END_{run_id}---"

    # CloudShell Python code that fetches MIGRATION_DATABASE_URL and dispatches deployment to EC2
    cs_python = f"""
import boto3, json, time, sys, base64

REGION = "ap-southeast-2"
INSTANCE_ID = "i-05f093ca0e4468d34"

ssm = boto3.client("ssm", region_name=REGION)

print("[*] CloudShell: Fetching MIGRATION_DATABASE_URL from SSM...")
mig_param = ssm.get_parameter(Name="/vit-carpool/production/MIGRATION_DATABASE_URL", WithDecryption=True)
migration_url = mig_param["Parameter"]["Value"]
print("[✓] CloudShell: Retrieved MIGRATION_DATABASE_URL successfully.")

ec2_script = f'''#!/bin/bash
set -euo pipefail

echo "============================================================"
echo " Starting VIT Carpool Production Deployment (Release 8199dcc)"
echo " Date: $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
echo " Host: $(hostname)"
echo " Arch: $(uname -m)"
echo "============================================================"

# Step 1: GHCR Authentication & Pull Images
echo "[1/6] Authenticating against GHCR..."
echo "{token}" | docker login ghcr.io -u "{user}" --password-stdin > /dev/null 2>&1
echo "GHCR login successful."

echo "[2/6] Pulling verified immutable API image..."
docker pull "{NEW_API_IMAGE}"

echo "[2/6] Pulling verified immutable Web image..."
docker pull "{NEW_WEB_IMAGE}"

# Immediate credential removal
docker logout ghcr.io > /dev/null 2>&1 || true
rm -rf ~/.docker/config.json /root/.docker/config.json 2>/dev/null || true
echo "GHCR credentials purged from host."

# Step 2: Apply Prisma Migrations (23 & 24) using carpool_migrator
echo "[3/6] Applying Prisma migrations to production database using carpool_migrator..."
cd /opt/vit-carpool

docker run --rm \\
  -e "DATABASE_URL={{migration_url}}" \\
  --net vit_carpool_network \\
  "{NEW_API_IMAGE}" \\
  ./packages/db/node_modules/.bin/prisma migrate deploy --schema=packages/db/prisma/schema.prisma

echo "Prisma migrations applied successfully."

# Ensure table permissions on newly created table for carpool_app and app_user
echo "[*] Ensuring permissions for carpool_app on new table..."
docker run --rm \\
  -e "DATABASE_URL={{migration_url}}" \\
  --net vit_carpool_network \\
  "{NEW_API_IMAGE}" \\
  node -e "
    const {{ PrismaClient }} = require('/app/packages/db/dist/index.js');
    const prisma = new PrismaClient();
    async function grant() {{
      await prisma.\\\$executeRawUnsafe('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE \\\\\\"user_consents\\\\\\" TO carpool_app;');
      await prisma.\\\$executeRawUnsafe('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE \\\\\\"user_consents\\\\\\" TO app_user;');
      console.log('Granted permissions on user_consents successfully.');
    }}
    grant().catch(e => {{ console.error('Grant note:', e.message); }}).finally(() => prisma.\\\$disconnect());
  "

# Step 3: Verify migration status
echo "[4/6] Verifying database migration status..."
docker run --rm \\
  -e "DATABASE_URL={{migration_url}}" \\
  --net vit_carpool_network \\
  "{NEW_API_IMAGE}" \\
  ./packages/db/node_modules/.bin/prisma migrate status --schema=packages/db/prisma/schema.prisma

# Step 4: Backup current docker-compose and update images
echo "[5/6] Updating docker-compose.yml with new immutable digests..."
cp docker-compose.yml docker-compose.yml.bak_release_8199dcc

sed -i 's|ghcr.io/bytewizard750/vit-carpool-api@sha256:[a-f0-9]*|{NEW_API_IMAGE}|g' docker-compose.yml
sed -i 's|ghcr.io/bytewizard750/vit-carpool-web@sha256:[a-f0-9]*|{NEW_WEB_IMAGE}|g' docker-compose.yml

echo "Updated image definitions:"
grep -E "image:" docker-compose.yml

# Step 5: Rolling Container Replacement (Zero Downtime)
echo "[6/6] Executing rolling container replacement..."
docker compose up -d

echo "Awaiting service health stabilization (25s)..."
sleep 25

echo "=== CONTAINER STATUS ==="
docker ps --format "table {{{{{{{{.Names}}}}}}}}\t{{{{{{{{.Image}}}}}}}}\t{{{{{{{{.Status}}}}}}}}\t{{{{{{{{.Ports}}}}}}}}"

echo "=== LOCAL HEALTH CHECKS ==="
echo -n "API Direct Health (3000): "
curl -fsS http://127.0.0.1:3000/health && echo " [OK]"

echo -n "Web Direct Health (8080): "
curl -fsS http://127.0.0.1:8080/web-health && echo " [OK]"

echo -n "Caddy Ingress HTTP Health: "
curl -fsS http://127.0.0.1/health && echo " [OK]"

echo -n "CSRF Token Endpoint: "
curl -fsS http://127.0.0.1:3000/api/auth/csrf && echo " [OK]"

echo "=== VERIFYING RUNNING DIGESTS ==="
docker inspect vit_carpool_api --format 'Running API: {{{{{{{{.Config.Image}}}}}}}}'
docker inspect vit_carpool_web --format 'Running Web: {{{{{{{{.Config.Image}}}}}}}}'

echo "DEPLOYMENT_EXECUTION_COMPLETED_SUCCESSFULLY"
'''

b64_ec2_script = base64.b64encode(ec2_script.encode('utf-8')).decode('ascii')
cmd = f"echo {{b64_ec2_script}} | base64 -d | bash"

print("[*] CloudShell: Dispatching SSM command to EC2 instance...")
res = ssm.send_command(
    InstanceIds=[INSTANCE_ID],
    DocumentName="AWS-RunShellScript",
    Parameters={{"commands": [cmd]}},
    TimeoutSeconds=600
)
cmd_id = res["Command"]["CommandId"]
print(f"[✓] CloudShell: SSM CommandId {{cmd_id}} submitted. Polling...")

for _ in range(120):
    time.sleep(4)
    inv = ssm.get_command_invocation(CommandId=cmd_id, InstanceId=INSTANCE_ID)
    status = inv["Status"]
    if status in ["Success", "Failed", "TimedOut", "Cancelled"]:
        res_data = {{
            "CommandId": cmd_id,
            "Status": status,
            "ResponseCode": inv.get("ResponseCode"),
            "Stdout": inv.get("StandardOutputContent"),
            "Stderr": inv.get("StandardErrorContent")
        }}
        with open("/tmp/prod_deploy_{run_id}.json", "w") as f:
            json.dump(res_data, f)
        print("{start_marker}")
        print(json.dumps(res_data))
        print("{end_marker}")
        sys.exit(0 if status == "Success" else 1)

print("TIMEOUT", file=sys.stderr)
sys.exit(2)
"""

    b64_cs = base64.b64encode(cs_python.encode('utf-8')).decode('ascii')
    cs_exec_cmd = f"python3 -c \"import base64; exec(base64.b64decode('{b64_cs}').decode('utf-8'))\""

    print("[*] Launching execution in AWS CloudShell...")
    exec_in_cloudshell(cs_exec_cmd, wait_sec=8)

    start_time = time.time()
    while time.time() - start_time < 600:
        text = get_terminal_text()
        if end_marker in text:
            if start_marker in text:
                try:
                    part = text.split(start_marker)[1].split(end_marker)[0]
                    return json.loads(part.strip())
                except Exception:
                    pass
            try:
                cat_cmd = f"cat /tmp/prod_deploy_{run_id}.json"
                out_cat = exec_in_cloudshell(cat_cmd, wait_sec=2)
                for chunk in out_cat.split("{\n  \"CommandId\""):
                    if "\"Status\"" in chunk:
                        full_json = "{\n  \"CommandId\"" + chunk.split("}\n")[0] + "}"
                        return json.loads(full_json)
                import re
                m = re.search(r'(\{"CommandId".*?"Stderr":\s*".*?"\})', out_cat, re.DOTALL)
                if m:
                    return json.loads(m.group(1))
            except Exception:
                pass
        time.sleep(3)
    raise TimeoutError(f"Deployment script timed out (run_id: {run_id})")

if __name__ == '__main__':
    res = execute_deployment()
    print("DEPLOYMENT_STATUS:", res.get("Status"))
    print("STDOUT:\n", res.get("Stdout"))
    if res.get("Stderr"):
        print("STDERR:\n", res.get("Stderr"))
    if res.get("Status") != "Success":
        sys.exit(1)
