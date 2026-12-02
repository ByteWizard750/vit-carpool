import sys
import os

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cloudshell_exec import exec_in_cloudshell

cs_code = '''
cat << 'EOF' > /tmp/test_ssm.py
import boto3, time

ssm = boto3.client("ssm", region_name="ap-southeast-2")
res = ssm.send_command(
    InstanceIds=["i-05f093ca0e4468d34"],
    DocumentName="AWS-RunShellScript",
    Parameters={"commands": ["docker ps --format 'table {{.Names}}\t{{.Status}}'"]},
    TimeoutSeconds=60
)
cmd_id = res["Command"]["CommandId"]

for _ in range(15):
    time.sleep(2)
    inv = ssm.get_command_invocation(CommandId=cmd_id, InstanceId="i-05f093ca0e4468d34")
    if inv["Status"] in ["Success", "Failed"]:
        print("SSM_STATUS:", inv["Status"])
        print(inv.get("StandardOutputContent"))
        break
EOF
python3 /tmp/test_ssm.py
'''

print(exec_in_cloudshell(cs_code, wait_sec=8))
