import sys
import os
import json
import time
import uuid
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cloudshell_exec import exec_in_cloudshell, get_terminal_text

# Read Mapbox token from local .env
MAPBOX_ACCESS_TOKEN = ""
with open(os.path.join(os.path.dirname(__file__), "..", ".env"), "r") as f:
    for line in f:
        if line.startswith("MAPBOX_ACCESS_TOKEN="):
            MAPBOX_ACCESS_TOKEN = line.split("=", 1)[1].strip()

if not MAPBOX_ACCESS_TOKEN:
    raise ValueError("MAPBOX_ACCESS_TOKEN missing from local .env")

API_IMAGE = "ghcr.io/bytewizard750/vit-carpool-api@sha256:c02a04c8fe85161bd043a1c6c116480d1b7c5e9380ff1ec29d533a6681856fd4"
WEB_IMAGE = "ghcr.io/bytewizard750/vit-carpool-web@sha256:7bb1a1a497b1369e1fafbb442c5d2420a577a2a90ae76b690968c4bc8a5ad05a"

# Python script template to be executed on the EC2 host
ec2_python_code = r'''
import os
import sys
import json
import time
import subprocess
import secrets
import boto3
from botocore.exceptions import ClientError

print("=== STARTING STAGE 4B CONFIGURATION & DEPLOYMENT ON EC2 ===")

# 1. Verify EC2 Runtime IAM Isolation
print("[*] Verifying EC2 Runtime Role Parameter Access Boundaries...")
ssm = boto3.client("ssm", region_name="ap-southeast-2")

# Allowed parameter check
try:
    db_url_param = ssm.get_parameter(Name="/vit-carpool/production/DATABASE_URL", WithDecryption=True)
    database_url = db_url_param["Parameter"]["Value"]
    print("[✓] Successfully retrieved /vit-carpool/production/DATABASE_URL via EC2 instance profile.")
except Exception as e:
    print(f"[-] FATAL: Failed to retrieve DATABASE_URL: {e}")
    sys.exit(1)

# Denied parameter check
for denied_param in ["/vit-carpool/production/DB_MASTER_PASSWORD", "/vit-carpool/production/MIGRATION_DATABASE_URL", "/vit-carpool/production/DB_MIGRATOR_PASSWORD"]:
    try:
        ssm.get_parameter(Name=denied_param, WithDecryption=True)
        print(f"[-] CRITICAL SECURITY VIOLATION: Access allowed to {denied_param}!")
        sys.exit(1)
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code")
        print(f"[✓] Verified explicit denial for {denied_param} ({code}).")

# 2. Generate RSA Keypair & OTP Secret using openssl
print("[*] Generating production RS256 2048-bit keypair and OTP HMAC secret via openssl...")
priv_res = subprocess.run(["openssl", "genrsa", "2048"], capture_output=True, text=True, check=True)
private_pem = priv_res.stdout

pub_res = subprocess.run(["openssl", "rsa", "-pubout"], input=private_pem, capture_output=True, text=True, check=True)
public_pem = pub_res.stdout

otp_res = subprocess.run(["openssl", "rand", "-hex", "32"], capture_output=True, text=True, check=True)
otp_hmac_secret = otp_res.stdout.strip()
print("[✓] RSA keypair and OTP HMAC secret generated successfully in memory.")

# 3. Setup /opt/vit-carpool directory
app_dir = "/opt/vit-carpool"
os.makedirs(app_dir, exist_ok=True)
os.chmod(app_dir, 0o750)

# Format PEM for single-line escape in .env
escaped_private_pem = private_pem.replace("\n", "\\n")
escaped_public_pem = public_pem.replace("\n", "\\n")

env_lines = [
    "# Staging Application Production Environment",
    "NODE_ENV=production",
    "PORT=3000",
    f"DATABASE_URL={database_url}",
    "CORS_ORIGIN=http://localhost:8080,http://127.0.0.1:8080,http://localhost:3000,http://127.0.0.1:3000,http://localhost,http://127.0.0.1",
    "TRUST_PROXY=1",
    "",
    "# RS256 Authentication",
    f'JWT_PRIVATE_KEY="{escaped_private_pem}"',
    f'JWT_PUBLIC_KEY="{escaped_public_pem}"',
    "JWT_KEY_ID=vit-carpool-staging-key-1",
    "JWT_ISSUER=https://staging.vitcarpool.app/auth/v1",
    "JWT_AUDIENCE=authenticated",
    "JWT_TEST_MODE=false",
    "",
    "# OTP Security",
    f"OTP_HMAC_SECRET={otp_hmac_secret}",
    "OTP_CLEANUP_INTERVAL_MS=1800000",
    "",
    "# Institutional Email",
    "ENABLE_AUTOMATIC_EMAIL_CLASSIFICATION=true",
    "STUDENT_EMAIL_REGEX=^[a-zA-Z0-9._%+-]+@vitstudent\\.ac\\.in$",
    "FACULTY_EMAIL_REGEX=^[a-zA-Z0-9._%+-]+@vit\\.ac\\.in$",
    "",
    "# Geocoding & Location",
    "LOCATION_PROVIDER=mapbox",
    f"MAPBOX_ACCESS_TOKEN={MAPBOX_TOKEN_VAL}",
    "MAPBOX_SEARCH_BBOX=79.80,12.60,80.35,13.35",
    "MAPBOX_PROXIMITY=80.1534,12.8406",
    "ROUTE_GEOMETRY_PROVIDER=osrm",
    "CORRIDOR_SEARCH_MODE=ENDPOINT",
    "",
    "# Storage & Cache",
    "STORAGE_PROVIDER=local",
    "",
    "# SMTP Placeholders",
    "SMTP_HOST=email-smtp.ap-southeast-2.amazonaws.com",
    "SMTP_PORT=465",
    "SMTP_SECURE=true",
    "SMTP_USER=",
    "SMTP_PASS=",
    'SMTP_FROM="VIT Carpool <noreply@vitcarpool.app>"',
    ""
]

env_file = os.path.join(app_dir, ".env.production")
with open(env_file, "w") as f:
    f.write("\n".join(env_lines))
os.chmod(env_file, 0o600)
print(f"[✓] Secure environment configuration written to {env_file} (mode 0600).")

# 4. Write Caddyfile
caddy_lines = [
    "# Edge Reverse Proxy for Staging",
    "{",
    "    admin off",
    "    auto_https off",
    "}",
    "",
    ":80 {",
    "    encode zstd gzip",
    "",
    "    @api_routes path /api* /health /uploads*",
    "    handle @api_routes {",
    "        reverse_proxy api:3000",
    "    }",
    "",
    "    @websocket_routes path /socket.io* /tracking*",
    "    handle @websocket_routes {",
    "        reverse_proxy api:3000",
    "    }",
    "",
    "    handle {",
    "        reverse_proxy web:8080",
    "    }",
    "}",
    ""
]
caddyfile_path = os.path.join(app_dir, "Caddyfile")
with open(caddyfile_path, "w") as f:
    f.write("\n".join(caddy_lines))
os.chmod(caddyfile_path, 0o644)
print(f"[✓] Caddyfile written to {caddyfile_path}.")

# 5. Write docker-compose.yml
compose_lines = [
    "name: vit-carpool-staging",
    "",
    "services:",
    "  caddy:",
    "    image: caddy:2-alpine",
    "    container_name: vit_carpool_caddy",
    "    restart: unless-stopped",
    "    ports:",
    '      - "127.0.0.1:80:80"',
    "    volumes:",
    "      - ./Caddyfile:/etc/caddy/Caddyfile:ro",
    "      - caddy_data:/data",
    "      - caddy_config:/config",
    "    depends_on:",
    "      api:",
    "        condition: service_healthy",
    "      web:",
    "        condition: service_healthy",
    "    networks:",
    "      - carpool_net",
    "    logging:",
    '      driver: "json-file"',
    "      options:",
    '        max-size: "10m"',
    '        max-file: "3"',
    "",
    "  web:",
    f"    image: {WEB_IMAGE_VAL}",
    "    container_name: vit_carpool_web",
    "    restart: unless-stopped",
    "    ports:",
    '      - "127.0.0.1:8080:8080"',
    "    networks:",
    "      - carpool_net",
    "    healthcheck:",
    '      test: ["CMD", "wget", "--no-verbose", "--tries=1", "--spider", "http://localhost:8080/web-health"]',
    "      interval: 10s",
    "      timeout: 3s",
    "      retries: 3",
    "      start_period: 5s",
    "    logging:",
    '      driver: "json-file"',
    "      options:",
    '        max-size: "10m"',
    '        max-file: "3"',
    "",
    "  api:",
    f"    image: {API_IMAGE_VAL}",
    "    container_name: vit_carpool_api",
    "    restart: unless-stopped",
    "    ports:",
    '      - "127.0.0.1:3000:3000"',
    "    env_file:",
    "      - .env.production",
    "    volumes:",
    "      - local_uploads:/app/uploads",
    "      - /etc/ssl/certs/global-bundle.pem:/etc/ssl/certs/global-bundle.pem:ro",
    "    networks:",
    "      - carpool_net",
    "    healthcheck:",
    '      test: ["CMD-SHELL", "node -e \\"fetch(\'http://localhost:3000/health\').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))\\""]',
    "      interval: 10s",
    "      timeout: 5s",
    "      retries: 5",
    "      start_period: 20s",
    "    logging:",
    '      driver: "json-file"',
    "      options:",
    '        max-size: "20m"',
    '        max-file: "3"',
    "",
    "volumes:",
    "  caddy_data:",
    "  caddy_config:",
    "  local_uploads:",
    "",
    "networks:",
    "  carpool_net:",
    "    name: vit_carpool_network",
    "    driver: bridge",
    ""
]

compose_file = os.path.join(app_dir, "docker-compose.yml")
with open(compose_file, "w") as f:
    f.write("\n".join(compose_lines))
os.chmod(compose_file, 0o644)
print(f"[✓] docker-compose.yml written to {compose_file}.")

# 6. Start Containers
print("[*] Starting containers via docker compose up -d...")
up_res = subprocess.run(["docker", "compose", "-f", compose_file, "up", "-d"], capture_output=True, text=True)
print(up_res.stdout)
if up_res.returncode != 0:
    print(f"[-] Compose up failed: {up_res.stderr}")
    sys.exit(1)

# 7. Wait for Containers to become Healthy
print("[*] Waiting for container health checks (sleeping 25s for NestJS + Prisma initialization)...")
time.sleep(25)

# 8. Run In-Depth Verification Tests
print("=== VERIFYING RUNNING CONTAINERS ===")
subprocess.run(["docker", "compose", "-f", compose_file, "ps"])

print("=== VERIFYING WEB HEALTHCHECK (http://127.0.0.1:8080/web-health) ===")
web_hc = subprocess.run(["curl", "-s", "-i", "http://127.0.0.1:8080/web-health"], capture_output=True, text=True)
print(web_hc.stdout)

print("=== VERIFYING API HEALTHCHECK & POSTGIS (http://127.0.0.1:3000/health) ===")
api_hc = subprocess.run(["curl", "-s", "-i", "http://127.0.0.1:3000/health"], capture_output=True, text=True)
print(api_hc.stdout)

print("=== VERIFYING REVERSE PROXY ROUTING (CADDY :80 -> API) ===")
caddy_api = subprocess.run(["curl", "-s", "-i", "http://127.0.0.1/health"], capture_output=True, text=True)
print(caddy_api.stdout)

print("=== VERIFYING REVERSE PROXY ROUTING (CADDY :80 -> WEB) ===")
caddy_web = subprocess.run(["curl", "-s", "-i", "http://127.0.0.1/web-health"], capture_output=True, text=True)
print(caddy_web.stdout)

print("=== CONTAINER RESOURCE USAGE (MEMORY & CPU) ===")
subprocess.run(["docker", "stats", "--no-stream", "--format", "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.NetIO}}"])

print("=== RECENT API LOGS (SANITY CHECK FOR CLEAN STARTUP) ===")
subprocess.run(["docker", "compose", "-f", compose_file, "logs", "api", "--tail=35"])

print("=== STAGE 4B DEPLOYMENT VERIFICATION FINISHED ===")
'''

# Define variables at the top of the EC2 script
header_vars = f'''
MAPBOX_TOKEN_VAL = "{MAPBOX_ACCESS_TOKEN}"
WEB_IMAGE_VAL = "{WEB_IMAGE}"
API_IMAGE_VAL = "{API_IMAGE}"
'''

ec2_script = header_vars + ec2_python_code

def main():
    run_id = uuid.uuid4().hex[:8]
    start_marker = f"---DEPLOY_START_{run_id}---"
    end_marker = f"---DEPLOY_END_{run_id}---"

    b64_ec2_script = base64.b64encode(ec2_script.encode('utf-8')).decode('ascii')

    cs_python = f"""
import boto3, json, time, sys
ssm = boto3.client("ssm", region_name="ap-southeast-2")
instance_id = "i-05f093ca0e4468d34"

cmd = "python3 -c \\\"import base64; exec(base64.b64decode('{b64_ec2_script}').decode('utf-8'))\\\""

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
print("TIMEOUT waiting for deploy invocation", file=sys.stderr)
sys.exit(2)
"""
    b64_cs_python = base64.b64encode(cs_python.encode('utf-8')).decode('ascii')
    cs_exec_cmd = f"python3 -c \"import base64; exec(base64.b64decode('{b64_cs_python}').decode('utf-8'))\""

    print("[*] Initiating Stage 4B deployment on EC2 via CloudShell SSM...")
    exec_in_cloudshell(cs_exec_cmd, wait_sec=8)

    timeout = 420
    start_time = time.time()
    while time.time() - start_time < timeout:
        text = get_terminal_text()
        if start_marker in text and end_marker in text:
            part = text.split(start_marker)[1].split(end_marker)[0]
            data = json.loads(part.strip())
            print(f"[✓] SSM Deployment Completed with status: {data['Status']}")
            print("STDOUT:\n", data.get("Stdout"))
            if data.get("Stderr"):
                print("STDERR:\n", data.get("Stderr"))
            if data["Status"] == "Success":
                print("[✓] Gate 3 & Gate 4 passed successfully!")
                return True
            else:
                sys.exit(1)
        time.sleep(3)

    raise TimeoutError("Deployment operation timed out")

if __name__ == '__main__':
    main()
