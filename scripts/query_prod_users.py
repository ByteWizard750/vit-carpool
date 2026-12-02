import sys
import os
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cloudshell_exec import exec_in_cloudshell

cs_code = """
cat << 'EOF' > /tmp/run_query.py
import boto3, json, time, sys, base64

REGION = "ap-southeast-2"
INSTANCE_ID = "i-05f093ca0e4468d34"

ssm = boto3.client("ssm", region_name=REGION)
mig_param = ssm.get_parameter(Name="/vit-carpool/production/MIGRATION_DATABASE_URL", WithDecryption=True)
migration_url = mig_param["Parameter"]["Value"]

ec2_bash = f'''#!/usr/bin/env bash
set -euo pipefail
NEW_API_IMAGE="ghcr.io/bytewizard750/vit-carpool-api@sha256:78e112c5db17c786ef21f67f80ca127002e50c2b6b5e25883594452a2463e5d8"

docker run --rm \\
  -e "DATABASE_URL={migration_url}" \\
  --net vit_carpool_network \\
  "$NEW_API_IMAGE" \\
  node -e '
const {{ PrismaClient }} = require("./packages/db/node_modules/@prisma/client");
const prisma = new PrismaClient();
async function main() {{
  const users = await prisma.user.findMany({{
    select: {{ id: true, email: true, role: true }}
  }});
  console.log("PROD_USERS_FOUND:", JSON.stringify(users));
}}
main().catch(console.error).finally(() => prisma.$disconnect());
'
'''

b64_ec2_script = base64.b64encode(ec2_bash.encode("utf-8")).decode("ascii")
cmd = "echo " + b64_ec2_script + " | base64 -d | bash"

res = ssm.send_command(
    InstanceIds=[INSTANCE_ID],
    DocumentName="AWS-RunShellScript",
    Parameters={"commands": [cmd]},
    TimeoutSeconds=60
)
cmd_id = res["Command"]["CommandId"]

for _ in range(20):
    time.sleep(3)
    inv = ssm.get_command_invocation(CommandId=cmd_id, InstanceId=INSTANCE_ID)
    status = inv["Status"]
    if status in ["Success", "Failed"]:
        print("INVOCATION_STATUS:", status)
        print("STDOUT:", inv.get("StandardOutputContent"))
        print("STDERR:", inv.get("StandardErrorContent"))
        break
EOF
python3 /tmp/run_query.py
"""

print(exec_in_cloudshell(cs_code, wait_sec=15))
