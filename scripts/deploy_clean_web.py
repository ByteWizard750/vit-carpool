import sys
import os

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cloudshell_exec import exec_in_cloudshell

cs_code = '''cat << 'EOF' > /tmp/do_clean_web_deploy.py
import boto3, time

ec2 = boto3.client("ec2", region_name="ap-southeast-2")
ssm = boto3.client("ssm", region_name="ap-southeast-2")
cf = boto3.client("cloudfront")

inst_id = "i-05f093ca0e4468d34"

# 1. Check EC2 state and start if stopped
inst_desc = ec2.describe_instances(InstanceIds=[inst_id])
curr_state = inst_desc["Reservations"][0]["Instances"][0]["State"]["Name"]
print(f"[*] Current EC2 state: {curr_state}")

if curr_state != "running":
    print("[*] Starting EC2 instance...")
    ec2.start_instances(InstanceIds=[inst_id])
    waiter = ec2.get_waiter("instance_running")
    waiter.wait(InstanceIds=[inst_id])
    print("[*] EC2 is running. Waiting for SSM agent to connect...")
    for _ in range(30):
        time.sleep(3)
        conns = ssm.describe_instance_information(Filters=[{"Key": "InstanceIds", "Values": [inst_id]}])
        if conns.get("InstanceInformationList"):
            print("[*] SSM Agent is ONLINE!")
            break

ec2_bash = """#!/usr/bin/env bash
set -euo pipefail
echo "=== DOWNLOADING FRESH PREBUILT WEB ASSETS ==="
rm -rf /tmp/clean_web_update
mkdir -p /tmp/clean_web_update

if command -v git &>/dev/null; then
    echo "Cloning via git..."
    rm -rf /tmp/git_web_release
    git clone --depth 1 -b web-release https://github.com/ByteWizard750/vit-carpool.git /tmp/git_web_release
    cp -r /tmp/git_web_release/apps/web/dist/. /tmp/clean_web_update/
    rm -rf /tmp/git_web_release
else
    echo "Fetching via curl archive..."
    curl -sL https://github.com/ByteWizard750/vit-carpool/archive/refs/heads/web-release.tar.gz | tar -xz --strip-components=4 -C /tmp/clean_web_update vit-carpool-web-release/apps/web/dist
fi

echo "=== CHECK EXTRACTED FILES ==="
ls -la /tmp/clean_web_update
ls -la /tmp/clean_web_update/assets

echo "=== COPYING INTO VIT_CARPOOL_WEB CONTAINER ==="
docker cp /tmp/clean_web_update/. vit_carpool_web:/usr/share/nginx/html/
docker exec vit_carpool_web nginx -s reload

echo "=== VERIFYING NEW INDEX.HTML SCRIPT TAG ==="
docker exec vit_carpool_web grep "index-" /usr/share/nginx/html/index.html

rm -rf /tmp/clean_web_update
echo "=== SUCCESS_DEPLOYED_TO_CONTAINER ==="
"""

import base64
b64_bash = base64.b64encode(ec2_bash.encode("utf-8")).decode("ascii")
cmd = f"echo '{b64_bash}' | base64 -d | bash"

print("[*] Sending clean web update command to EC2 via SSM...")
res = ssm.send_command(
    InstanceIds=[inst_id],
    DocumentName="AWS-RunShellScript",
    Parameters={"commands": [cmd]},
    TimeoutSeconds=120
)
cmd_id = res["Command"]["CommandId"]

for _ in range(35):
    time.sleep(3)
    inv = ssm.get_command_invocation(CommandId=cmd_id, InstanceId=inst_id)
    if inv["Status"] in ["Success", "Failed"]:
        print("SSM_STATUS:", inv["Status"])
        print("STDOUT:")
        print(inv.get("StandardOutputContent"))
        print("STDERR:")
        print(inv.get("StandardErrorContent"))
        break

print("[*] Invalidating CloudFront cache...")
inv_res = cf.create_invalidation(
    DistributionId="E2Y4W8ZL50MVD3",
    InvalidationBatch={
        "Paths": {
            "Quantity": 1,
            "Items": ["/*"]
        },
        "CallerReference": f"web-fresh-{int(time.time())}"
    }
)
print("CLOUDFRONT_INVALIDATION_ID:", inv_res["Invalidation"]["Id"])
print("ALL_DONE")
EOF
python3 /tmp/do_clean_web_deploy.py
'''

print(exec_in_cloudshell(cs_code, wait_sec=25))
