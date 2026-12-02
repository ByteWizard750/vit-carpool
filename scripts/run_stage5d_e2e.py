import sys
import os
import json
import base64
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ec2_runner import run_ec2_cmd

print("=== EXECUTING STAGE 5D COMPREHENSIVE E2E VERIFICATION ===")

suite_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "stage5d_complete_suite.js")
with open(suite_file, "r") as f:
    suite_code = f.read()

b64_code = base64.b64encode(suite_code.strip().encode("utf-8")).decode("ascii")

print(f"Loaded suite script: {len(suite_code)} bytes, b64: {len(b64_code)} bytes")
cmd = f"echo {b64_code} | base64 -d | docker exec -i vit_carpool_api node"

print("Dispatching suite to EC2 vit_carpool_api container...")
suite_res = run_ec2_cmd([cmd], timeout=180)

print("SUITE EXECUTION STATUS:", suite_res["Status"])
stdout = suite_res.get("Stdout", "")
stderr = suite_res.get("Stderr", "")

print("--- SUITE STDOUT ---")
print(stdout)
if stderr:
    print("--- SUITE STDERR ---")
    print(stderr)

# Save suite results to local JSON
parsed_results = []
if "RESULTS_START" in stdout and "RESULTS_END" in stdout:
    try:
        raw_json = stdout.split("RESULTS_START")[1].split("RESULTS_END")[0].strip()
        parsed_results = json.loads(raw_json)
        with open("/tmp/stage5d_results.json", "w") as f:
            json.dump(parsed_results, f, indent=2)
        print(f"Parsed {len(parsed_results)} test results successfully.")
    except Exception as e:
        print(f"Error parsing JSON results: {e}")

# Now run Host-level checks
print("\n=== RUNNING HOST-LEVEL HTTPS, CONTAINER STATS & SECURITY AUDIT ===")
host_cmds = [
    "echo '--- CADDY HTTPS HEADERS ---' ; curl -sk -I https://localhost/",
    "echo '--- SERVICE WORKER OVER HTTPS ---' ; curl -sk https://localhost/sw.js | head -n 5",
    "echo '--- MANIFEST OVER HTTPS ---' ; curl -sk https://localhost/manifest.json | head -n 5",
    "echo '--- CONTAINER STATUS ---' ; docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'",
    "echo '--- CONTAINER RESOURCE USAGE ---' ; docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.NetIO}}'",
    "echo '--- DB HEALTH & POSTGIS VERSION ---' ; docker exec vit_carpool_api node -e \"const { PrismaClient } = require('/app/packages/db'); const p = new PrismaClient(); p.\\$queryRawUnsafe('SELECT version(), postgis_full_version();').then(r => { console.log(JSON.stringify(r)); process.exit(0); });\"",
    "echo '--- LEAK DETECTION IN API LOGS ---' ; docker logs vit_carpool_api 2>&1 | tail -n 100 | grep -iE '\"(password|secret|key|token|otp)\":\\s*\"[^\"]+\"' || echo 'NO_SECRETS_FOUND_IN_LOGS'"
]

host_res = run_ec2_cmd(host_cmds, timeout=120)
print("HOST CHECKS STATUS:", host_res["Status"])
print("--- HOST CHECKS STDOUT ---")
print(host_res.get("Stdout", ""))
if host_res.get("Stderr"):
    print("--- HOST CHECKS STDERR ---")
    print(host_res.get("Stderr", ""))

with open("/tmp/stage5d_host_checks.txt", "w") as f:
    f.write(host_res.get("Stdout", ""))

print("\n=== STAGE 5D EXECUTION RUNNER COMPLETE ===")
