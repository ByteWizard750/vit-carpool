import sys
import os
import json
import time
import uuid
import subprocess
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cloudshell_exec import exec_in_cloudshell, get_terminal_text

NEW_API_DIGEST = "sha256:a109d78fbbc1fc7a30b8b3e7d136664d10af82bebc18fb9f1150f027d767719b"
NEW_WEB_DIGEST = "sha256:daa9c5da7fc43bf8465ca0d80020a596987aee083f75a605a08fc86634a75879"

NEW_API_IMAGE = f"ghcr.io/bytewizard750/vit-carpool-api@{NEW_API_DIGEST}"
NEW_WEB_IMAGE = f"ghcr.io/bytewizard750/vit-carpool-web@{NEW_WEB_DIGEST}"

def get_ghcr_token():
    p = subprocess.run(['docker-credential-desktop', 'get'], input=b'https://ghcr.io\n', capture_output=True)
    if p.returncode != 0:
        p = subprocess.run(['docker-credential-desktop', 'get'], input=b'ghcr.io\n', capture_output=True)
    data = json.loads(p.stdout)
    user = data.get('Username')
    token = data.get('Secret')
    if not user or not token:
        raise ValueError("Could not retrieve GHCR credentials from docker store")
    return user, token

def main():
    print("[*] Retrieving GHCR credentials securely into memory...")
    user, token = get_ghcr_token()
    print(f"[✓] Credentials retrieved for user '{user}' (token length: {len(token)} chars).")

    run_id = uuid.uuid4().hex[:8]
    start_marker = f"---STAGE6B_DEPLOY_START_{run_id}---"
    end_marker = f"---STAGE6B_DEPLOY_END_{run_id}---"

    ec2_script = f"""#!/bin/bash
set -e
echo "Starting Stage 6B Hardened Image Deployment on EC2..."

# 1. GHCR Login
echo "{token}" | docker login ghcr.io -u "{user}" --password-stdin > /dev/null 2>&1
echo "GHCR_LOGIN_SUCCESS"

# 2. Pull Hardened API Image
echo "Pulling hardened API image: {NEW_API_IMAGE}..."
docker pull "{NEW_API_IMAGE}"

# 3. Pull Hardened Web Image
echo "Pulling hardened Web image: {NEW_WEB_IMAGE}..."
docker pull "{NEW_WEB_IMAGE}"

# 4. Immediate GHCR Logout & cleanup
docker logout ghcr.io > /dev/null 2>&1 || true
rm -rf ~/.docker/config.json /root/.docker/config.json 2>/dev/null || true
echo "GHCR_LOGOUT_SUCCESS"

# 5. Backup current docker-compose.yml
cd /opt/vit-carpool
cp docker-compose.yml docker-compose.yml.bak_stage6a

# 6. Update docker-compose.yml with new immutable digests
sed -i 's|ghcr.io/bytewizard750/vit-carpool-api@sha256:[a-f0-9]*|{NEW_API_IMAGE}|g' docker-compose.yml
sed -i 's|ghcr.io/bytewizard750/vit-carpool-web@sha256:[a-f0-9]*|{NEW_WEB_IMAGE}|g' docker-compose.yml

echo "=== UPDATED DOCKER-COMPOSE.YML ==="
grep -E "image:" docker-compose.yml

# 7. Restart services with new images
docker compose up -d

# 8. Wait for containers to achieve healthy state
echo "Waiting 15 seconds for health checks..."
sleep 15

# 9. Verify container status
echo "=== CONTAINER STATUS ==="
docker ps --format "table {{{{.Names}}}}\t{{{{.Image}}}}\t{{{{.Status}}}}\t{{{{.Ports}}}}"

# 10. Health check verifications
echo "=== HEALTH CHECK VERIFICATION ==="
echo -n "API Direct Health (3000): "
curl -fsS http://127.0.0.1:3000/health && echo " [OK]"

echo -n "Web Direct Health (8080): "
curl -fsS http://127.0.0.1:8080/web-health && echo " [OK]"

echo -n "Caddy Ingress HTTP Health: "
curl -fsS http://127.0.0.1/health && echo " [OK]"

echo -n "Caddy Ingress HTTPS Health: "
curl -kfsS https://127.0.0.1/health && echo " [OK]"

echo -n "CSRF Token Endpoint: "
curl -fsS http://127.0.0.1:3000/api/auth/csrf && echo " [OK]"

# 11. Verify non-root user execution
echo "=== SECURITY CONTEXT (NON-ROOT) ==="
docker inspect vit_carpool_api --format 'API User: {{{{.Config.User}}}}'
docker inspect vit_carpool_web --format 'Web User: {{{{.Config.User}}}}'

echo "STAGE_6B_DEPLOYMENT_COMPLETE"
"""

    b64_ec2_script = base64.b64encode(ec2_script.encode('utf-8')).decode('ascii')

    cs_python = f"""
import boto3, json, time, sys
ssm = boto3.client("ssm", region_name="ap-southeast-2")
instance_id = "i-05f093ca0e4468d34"

cmd = "echo {b64_ec2_script} | base64 -d | bash"

res = ssm.send_command(
    InstanceIds=[instance_id],
    DocumentName="AWS-RunShellScript",
    Parameters={{"commands": [cmd]}},
    TimeoutSeconds=600
)
cmd_id = res["Command"]["CommandId"]

for _ in range(150):
    time.sleep(3)
    inv = ssm.get_command_invocation(CommandId=cmd_id, InstanceId=instance_id)
    status = inv["Status"]
    if status in ["Success", "Failed", "TimedOut", "Cancelled"]:
        res_data = {{
            "CommandId": cmd_id,
            "Status": status,
            "ResponseCode": inv.get("ResponseCode"),
            "Stdout": inv.get("StandardOutputContent"),
            "Stderr": inv.get("StandardErrorContent")
        }}
        with open("/tmp/ssm_deploy_{run_id}.json", "w") as f:
            json.dump(res_data, f)
        print("{start_marker}")
        print(json.dumps(res_data))
        print("{end_marker}")
        sys.exit(0 if status == "Success" else 1)
print("TIMEOUT waiting for deployment", file=sys.stderr)
sys.exit(2)
"""
    b64_cs_python = base64.b64encode(cs_python.encode('utf-8')).decode('ascii')
    cs_exec_cmd = f"python3 -c \"import base64; exec(base64.b64decode('{b64_cs_python}').decode('utf-8'))\""

    print("[*] Initiating Stage 6B Hardened Deployment via CloudShell SSM...")
    exec_in_cloudshell(cs_exec_cmd, wait_sec=8)

    timeout = 420
    start_time = time.time()
    while time.time() - start_time < timeout:
        text = get_terminal_text()
        if end_marker in text:
            if start_marker in text:
                try:
                    part = text.split(start_marker)[1].split(end_marker)[0]
                    data = json.loads(part.strip())
                    print(f"[✓] Deployment Completed with status: {data['Status']}")
                    print("STDOUT:\n", data.get("Stdout"))
                    if data.get("Stderr"):
                        print("STDERR:\n", data.get("Stderr"))
                    return data
                except Exception as e:
                    print(f"Parse error: {e}")
            try:
                cat_cmd = f"cat /tmp/ssm_deploy_{run_id}.json"
                out_cat = exec_in_cloudshell(cat_cmd, wait_sec=2)
                for chunk in out_cat.split("{\n  \"CommandId\""):
                    if "\"Status\"" in chunk:
                        full_json = "{\n  \"CommandId\"" + chunk.split("}\n")[0] + "}"
                        data = json.loads(full_json)
                        print(f"[✓] Deployment Completed with status: {data['Status']}")
                        print("STDOUT:\n", data.get("Stdout"))
                        return data
            except Exception as e:
                pass
        time.sleep(3)

    raise TimeoutError("Deployment operation timed out")

if __name__ == '__main__':
    main()

