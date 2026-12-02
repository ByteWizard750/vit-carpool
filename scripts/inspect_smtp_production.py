import sys
import os
import time
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cloudshell_exec import exec_in_cloudshell, get_terminal_text

def main():
    cs_script = '''
import boto3, json, time, sys, base64

REGION = "ap-southeast-2"
INSTANCE_ID = "i-05f093ca0e4468d34"

ssm = boto3.client("ssm", region_name=REGION)

ec2_bash = """#!/usr/bin/env bash
echo "=== SMTP ENV VARIABLES FROM HOST ==="
grep -E 'SMTP_' /opt/vit-carpool/.env.production | sed -E 's/SMTP_PASS=.*/SMTP_PASS=[REDACTED]/' || echo "No SMTP_ found in .env.production"

echo "=== EMAIL SERVICE STARTUP LOG FROM DOCKER ==="
docker logs vit_carpool_api 2>&1 | grep -E "EmailService|SMTP|transporter" || echo "No EmailService log found"
"""

b64_ec2_script = base64.b64encode(ec2_bash.encode('utf-8')).decode('ascii')
cmd = "echo " + b64_ec2_script + " | base64 -d | bash"

res = ssm.send_command(
    InstanceIds=[INSTANCE_ID],
    DocumentName="AWS-RunShellScript",
    Parameters={"commands": [cmd]},
    TimeoutSeconds=60
)
cmd_id = res["Command"]["CommandId"]

for _ in range(15):
    time.sleep(2)
    inv = ssm.get_command_invocation(CommandId=cmd_id, InstanceId=INSTANCE_ID)
    status = inv["Status"]
    if status in ["Success", "Failed"]:
        print("=== SSM_INSPECTION_RESULT ===")
        print(inv.get("StandardOutputContent"))
        print("=== END_RESULT ===")
        break
'''
    b64_cs = base64.b64encode(cs_script.encode('utf-8')).decode('ascii')
    cs_exec_cmd = f"python3 -c \"import base64; exec(base64.b64decode('{b64_cs}').decode('utf-8'))\""
    exec_in_cloudshell(cs_exec_cmd, wait_sec=8)
    time.sleep(4)
    print(get_terminal_text()[-2000:])

if __name__ == '__main__':
    main()
