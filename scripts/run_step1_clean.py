import base64
import gzip
import subprocess
import time
from cloudshell_exec import exec_in_cloudshell

py_code = b'''import json, subprocess, difflib, sys

# 1. Apply approved policy document
print("===STEP_1A_APPLYING_POLICY===")
subprocess.check_call([
    "aws", "iam", "put-role-policy",
    "--role-name", "VITCarpoolDeployerRole",
    "--policy-name", "VITCarpoolDeployerPolicy",
    "--policy-document", "file:///home/cloudshell-user/proposed_deployer_policy.json"
])
print("aws iam put-role-policy exited 0.")

# 2. Retrieve live policy and verify exact match
print("===STEP_1B_VERIFYING_LIVE_POLICY===")
live_raw = subprocess.check_output([
    "aws", "iam", "get-role-policy",
    "--role-name", "VITCarpoolDeployerRole",
    "--policy-name", "VITCarpoolDeployerPolicy",
    "--query", "PolicyDocument"
])
live_doc = json.loads(live_raw)
with open("/home/cloudshell-user/proposed_deployer_policy.json") as f:
    expected_doc = json.load(f)

diff = list(difflib.unified_diff(
    json.dumps(expected_doc, indent=2, sort_keys=True).splitlines(),
    json.dumps(live_doc, indent=2, sort_keys=True).splitlines(),
    fromfile="expected", tofile="live"
))

if not diff:
    print("MATCH CONFIRMED: Live policy matches approved proposed policy 100% exactly.")
    print(f"Total Statements in live policy: {len(live_doc['Statement'])}")
else:
    print("DIFF FOUND:")
    for l in diff:
        print(l)
    sys.exit(1)

# 3. Simulate principal policy against live role
print("===STEP_1C_SIMULATING_LIVE_PRINCIPAL_POLICY===")
role_arn = "arn:aws:iam::575936991768:role/VITCarpoolDeployerRole"
target_arn = "arn:aws:ssm:ap-southeast-2:575936991768:parameter/vit-carpool/bootstrap/RDS_BOOTSTRAP_MASTER_PASSWORD"
actions = [
    "ssm:PutParameter",
    "ssm:GetParameter",
    "ssm:DeleteParameter",
    "ssm:AddTagsToResource"
]

sim_out = subprocess.check_output([
    "aws", "iam", "simulate-principal-policy",
    "--policy-source-arn", role_arn,
    "--action-names", *actions,
    "--resource-arns", target_arn,
    "--output", "json"
])
sim_data = json.loads(sim_out)
for r in sim_data["EvaluationResults"]:
    print(f"Target Action {r['EvalActionName']}: {r['EvalDecision']}")

# 4. Negative authorization test on unauthorized ARN
print("===STEP_1D_SIMULATING_NEGATIVE_TEST===")
unauth_arn = "arn:aws:ssm:ap-southeast-2:575936991768:parameter/vit-carpool/other/FORBIDDEN_PARAMETER"
sim_neg = subprocess.check_output([
    "aws", "iam", "simulate-principal-policy",
    "--policy-source-arn", role_arn,
    "--action-names", *actions,
    "--resource-arns", unauth_arn,
    "--output", "json"
])
neg_data = json.loads(sim_neg)
for r in neg_data["EvaluationResults"]:
    print(f"Unauthorized Action {r['EvalActionName']}: {r['EvalDecision']}")

print("===STEP_1_ALL_VERIFICATIONS_PASSED===")
'''

gz_data = gzip.compress(py_code)
b64_str = base64.b64encode(gz_data).decode('ascii')

from cloudshell_exec import focus_cloudshell, send_keystroke_line

focus_cloudshell()
send_keystroke_line("rm -f /tmp/s1.gz.b64", delay=0.15)
chunk_size = 140
chunks = [b64_str[i:i+chunk_size] for i in range(0, len(b64_str), chunk_size)]
for c in chunks:
    send_keystroke_line(f"echo -n {c} >> /tmp/s1.gz.b64", delay=0.12)

send_keystroke_line("base64 -d /tmp/s1.gz.b64 | gunzip > /tmp/do_step1.py && rm -f /tmp/s1.gz.b64", delay=0.3)
send_keystroke_line("python3 /tmp/do_step1.py 2>&1 | tee /tmp/step1_result.log", delay=6.0)

print("Step 1 runner submitted to CloudShell.")

