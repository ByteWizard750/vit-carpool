import sys
import os
import json
import time
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cloudshell_exec import exec_in_cloudshell, get_terminal_text

def run_ec2_cmd(commands_list, timeout=300):
    run_id = uuid.uuid4().hex[:8]
    start_marker = f"---INVOCATION_START_{run_id}---"
    end_marker = f"---INVOCATION_END_{run_id}---"
    
    script = f'''
import boto3, json, time, sys
ssm = boto3.client("ssm", region_name="ap-southeast-2")
instance_id = "i-05f093ca0e4468d34"
cmds = {json.dumps(commands_list)}

res = ssm.send_command(
    InstanceIds=[instance_id],
    DocumentName="AWS-RunShellScript",
    Parameters={{"commands": cmds}},
    TimeoutSeconds=300
)
cmd_id = res["Command"]["CommandId"]

# Poll for completion
for _ in range(90):
    time.sleep(2)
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
        with open("/tmp/ssm_res_{run_id}.json", "w") as f:
            json.dump(res_data, f)
        print("{start_marker}")
        print(json.dumps(res_data))
        print("{end_marker}")
        sys.exit(0 if status == "Success" else 1)
print("TIMEOUT waiting for command invocation", file=sys.stderr)
sys.exit(2)
'''
    import base64
    b64_script = base64.b64encode(script.encode('utf-8')).decode('ascii')
    cs_cmd = f"python3 -c \"import base64; exec(base64.b64decode('{b64_script}').decode('utf-8'))\""
    
    exec_in_cloudshell(cs_cmd, wait_sec=6)
    
    start_time = time.time()
    while time.time() - start_time < timeout:
        text = get_terminal_text()
        if end_marker in text:
            if start_marker in text:
                try:
                    part = text.split(start_marker)[1].split(end_marker)[0]
                    data = json.loads(part.strip())
                    return data
                except Exception:
                    pass
            # If start_marker was scrolled off, read from /tmp/ssm_res_{run_id}.json in cloudshell
            try:
                cat_cmd = f"cat /tmp/ssm_res_{run_id}.json"
                out_cat = exec_in_cloudshell(cat_cmd, wait_sec=2)
                # Find valid JSON object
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
        time.sleep(2)
        
    raise TimeoutError(f"Timed out waiting for SSM execution via CloudShell (run_id: {run_id})")

if __name__ == '__main__':
    cmds = sys.argv[1:] if len(sys.argv) > 1 else ["uptime", "free -m", "df -h /", "docker --version"]
    res = run_ec2_cmd(cmds)
    print("STATUS:", res["Status"])
    print("STDOUT:\n", res["Stdout"])
    if res["Stderr"]:
        print("STDERR:\n", res["Stderr"])
