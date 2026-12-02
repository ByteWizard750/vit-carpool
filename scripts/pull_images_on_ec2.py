import sys
import os
import json
import time
import uuid
import subprocess
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cloudshell_exec import exec_in_cloudshell, get_terminal_text

API_DIGEST = "sha256:c02a04c8fe85161bd043a1c6c116480d1b7c5e9380ff1ec29d533a6681856fd4"
WEB_DIGEST = "sha256:7bb1a1a497b1369e1fafbb442c5d2420a577a2a90ae76b690968c4bc8a5ad05a"

API_IMAGE = f"ghcr.io/bytewizard750/vit-carpool-api@{API_DIGEST}"
WEB_IMAGE = f"ghcr.io/bytewizard750/vit-carpool-web@{WEB_DIGEST}"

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
    start_marker = f"---PULL_START_{run_id}---"
    end_marker = f"---PULL_END_{run_id}---"

    # Shell script to run on EC2
    ec2_script = f"""#!/bin/bash
set -e
echo "Starting secure image pull on EC2..."

# 1. Login to GHCR silently
echo "{token}" | docker login ghcr.io -u "{user}" --password-stdin > /dev/null 2>&1
echo "GHCR_LOGIN_SUCCESS"

# 2. Pull API image
echo "Pulling API image by immutable digest: {API_IMAGE}..."
docker pull "{API_IMAGE}"

# 3. Pull Web image
echo "Pulling Web image by immutable digest: {WEB_IMAGE}..."
docker pull "{WEB_IMAGE}"

# 4. Tag images locally for docker-compose reference
docker tag "{API_IMAGE}" "ghcr.io/bytewizard750/vit-carpool-api:staging"
docker tag "{API_IMAGE}" "ghcr.io/bytewizard750/vit-carpool-api:latest"
docker tag "{WEB_IMAGE}" "ghcr.io/bytewizard750/vit-carpool-web:staging"
docker tag "{WEB_IMAGE}" "ghcr.io/bytewizard750/vit-carpool-web:latest"

# 5. Immediate logout and cleanup
docker logout ghcr.io > /dev/null 2>&1 || true
rm -rf ~/.docker/config.json /root/.docker/config.json 2>/dev/null || true
echo "GHCR_LOGOUT_SUCCESS"

# 6. Verification
echo "=== DOCKER IMAGES ON EC2 ==="
docker images --digests --format "table {{{{.Repository}}}}\t{{{{.Tag}}}}\t{{{{.Digest}}}}\t{{{{.Size}}}}"

echo "=== INSPECT ARCHITECTURES ==="
docker image inspect "{API_IMAGE}" --format "API: {{{{.Architecture}}}} ({{{{.Os}}}})"
docker image inspect "{WEB_IMAGE}" --format "WEB: {{{{.Architecture}}}} ({{{{.Os}}}})"
"""

    b64_ec2_script = base64.b64encode(ec2_script.encode('utf-8')).decode('ascii')

    # CloudShell Python code that triggers SSM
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
        print("{start_marker}")
        print(json.dumps({{
            "CommandId": cmd_id,
            "Status": status,
            "ResponseCode": inv.get("ResponseCode"),
            "Stdout": inv.get("StandardOutputContent"),
            "Stderr": inv.get("StandardErrorContent")
        }}))
        print("{end_marker}")
        sys.exit(0 if status == "Success" else 1)
print("TIMEOUT waiting for pull invocation", file=sys.stderr)
sys.exit(2)
"""
    b64_cs_python = base64.b64encode(cs_python.encode('utf-8')).decode('ascii')
    cs_exec_cmd = f"python3 -c \"import base64; exec(base64.b64decode('{b64_cs_python}').decode('utf-8'))\""

    print("[*] Initiating secure pull command via CloudShell SSM...")
    exec_in_cloudshell(cs_exec_cmd, wait_sec=8)

    timeout = 420
    start_time = time.time()
    while time.time() - start_time < timeout:
        text = get_terminal_text()
        if start_marker in text and end_marker in text:
            part = text.split(start_marker)[1].split(end_marker)[0]
            data = json.loads(part.strip())
            print(f"[✓] SSM Command Completed with status: {data['Status']}")
            print("STDOUT:\n", data.get("Stdout"))
            if data.get("Stderr"):
                print("STDERR:\n", data.get("Stderr"))
            if data["Status"] == "Success":
                print("[✓] Gate 2 passed successfully!")
                return True
            else:
                sys.exit(1)
        time.sleep(3)

    raise TimeoutError("Pull operation timed out")

if __name__ == '__main__':
    main()

