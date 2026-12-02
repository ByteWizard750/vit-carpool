import sys
import os

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cloudshell_exec import exec_in_cloudshell

cs_code = '''
cat << 'EOF' > /tmp/deploy_web.py
import boto3, time

ssm = boto3.client("ssm", region_name="ap-southeast-2")
cf = boto3.client("cloudfront")

ec2_bash = """#!/usr/bin/env bash
set -euo pipefail
echo "=== DOWNLOADING FRESH PREBUILT WEB ASSETS FROM GITHUB ==="
rm -rf /tmp/web_update
mkdir -p /tmp/web_update

curl -sL https://github.com/ByteWizard750/vit-carpool/archive/refs/heads/web-release.tar.gz | tar -xz --strip-components=4 -C /tmp/web_update vit-carpool-web-release/apps/web/dist

echo "=== CLEANING OLD NGINX DIST WITH ROOT ==="
docker exec -u 0 vit_carpool_web rm -rf /usr/share/nginx/html/dist

echo "=== COPYING INTO RUNNING VIT_CARPOOL_WEB CONTAINER ==="
docker cp /tmp/web_update/. vit_carpool_web:/usr/share/nginx/html/

echo "=== ENSURING CORRECT PERMISSIONS ==="
docker exec -u 0 vit_carpool_web chown -R nginx:nginx /usr/share/nginx/html || true

echo "=== RELOADING NGINX ==="
docker exec vit_carpool_web nginx -s reload

echo "=== VERIFYING NGINX CONTENTS ==="
docker exec vit_carpool_web ls -la /usr/share/nginx/html

rm -rf /tmp/web_update
echo "=== WEB DEPLOYMENT COMPLETE ON EC2 ==="
"""

import base64
b64_bash = base64.b64encode(ec2_bash.encode("utf-8")).decode("ascii")
cmd = f"echo '{b64_bash}' | base64 -d | bash"

print("[*] Sending web deployment command to EC2...")
res = ssm.send_command(
    InstanceIds=["i-05f093ca0e4468d34"],
    DocumentName="AWS-RunShellScript",
    Parameters={"commands": [cmd]},
    TimeoutSeconds=90
)
cmd_id = res["Command"]["CommandId"]

for _ in range(25):
    time.sleep(2)
    inv = ssm.get_command_invocation(CommandId=cmd_id, InstanceId="i-05f093ca0e4468d34")
    if inv["Status"] in ["Success", "Failed"]:
        print("SSM_STATUS:", inv["Status"])
        print(inv.get("StandardOutputContent"))
        if inv["Status"] == "Failed":
            print("STDERR:", inv.get("StandardErrorContent"))
        break

print("[*] Creating CloudFront cache invalidation...")
inv_res = cf.create_invalidation(
    DistributionId="E2Y4W8ZL50MVD3",
    InvalidationBatch={
        "Paths": {
            "Quantity": 1,
            "Items": ["/*"]
        },
        "CallerReference": f"web-deploy-{int(time.time())}"
    }
)
print("CLOUDFRONT_INVALIDATION_ID:", inv_res["Invalidation"]["Id"])
print("ALL_LIVE_DEPLOY_DONE")
EOF
python3 /tmp/deploy_web.py
'''

print(exec_in_cloudshell(cs_code, wait_sec=15))
