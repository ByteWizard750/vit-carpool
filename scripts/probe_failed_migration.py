import sys
import os
import json
import time
import subprocess
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cloudshell_exec import exec_in_cloudshell, get_terminal_text

def main():
    cs_script = '''
import boto3, json, time, sys, base64

REGION = "ap-southeast-2"
INSTANCE_ID = "i-05f093ca0e4468d34"

ssm = boto3.client("ssm", region_name=REGION)
mig_param = ssm.get_parameter(Name="/vit-carpool/production/MIGRATION_DATABASE_URL", WithDecryption=True)
migration_url = mig_param["Parameter"]["Value"]

ec2_bash = f"""#!/usr/bin/env bash
set -euo pipefail

NEW_API_IMAGE="ghcr.io/bytewizard750/vit-carpool-api@sha256:78e112c5db17c786ef21f67f80ca127002e50c2b6b5e25883594452a2463e5d8"

echo "=== CHECKING FAILED MIGRATION RECORD IN _PRISMA_MIGRATIONS ==="
docker run --rm \\
  -e "DATABASE_URL={migration_url}" \\
  --net vit_carpool_network \\
  "$NEW_API_IMAGE" \\
  ./packages/db/node_modules/.bin/prisma db execute --stdin --schema=packages/db/prisma/schema.prisma << 'EOSQL'
SELECT id, migration_name, started_at, finished_at, rolled_back_at, applied_steps_count
FROM _prisma_migrations
ORDER BY started_at DESC
LIMIT 5;
EOSQL

echo "=== CHECKING IF user_consents TABLE ALREADY EXISTS ==="
docker run --rm \\
  -e "DATABASE_URL={migration_url}" \\
  --net vit_carpool_network \\
  "$NEW_API_IMAGE" \\
  ./packages/db/node_modules/.bin/prisma db execute --stdin --schema=packages/db/prisma/schema.prisma << 'EOSQL'
SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = 'user_consents';
EOSQL
"""

b64_ec2_script = base64.b64encode(ec2_bash.encode('utf-8')).decode('ascii')
cmd = "echo " + b64_ec2_script + " | base64 -d | bash"

res = ssm.send_command(
    InstanceIds=[INSTANCE_ID],
    DocumentName="AWS-RunShellScript",
    Parameters={"commands": [cmd]},
    TimeoutSeconds=120
)
cmd_id = res["Command"]["CommandId"]

for _ in range(30):
    time.sleep(3)
    inv = ssm.get_command_invocation(CommandId=cmd_id, InstanceId=INSTANCE_ID)
    status = inv["Status"]
    if status in ["Success", "Failed"]:
        print("---OUTPUT_START---")
        print(inv.get("StandardOutputContent"))
        print(inv.get("StandardErrorContent"))
        print("---OUTPUT_END---")
        break
'''
    b64_cs = base64.b64encode(cs_script.encode('utf-8')).decode('ascii')
    cs_exec_cmd = f"python3 -c \"import base64; exec(base64.b64decode('{b64_cs}').decode('utf-8'))\""
    exec_in_cloudshell(cs_exec_cmd, wait_sec=15)
    time.sleep(5)
    print(get_terminal_text()[-1000:])

if __name__ == '__main__':
    main()
