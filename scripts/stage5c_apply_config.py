import os
import sys
import base64
import json

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ec2_runner import run_ec2_cmd

# Extract required keys
env = {}
with open(".env", "r") as f:
    for line in f:
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if "=" in line:
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip()
            if (v.startswith('"') and v.endswith('"')) or (v.startswith("'") and v.endswith("'")):
                v = v[1:-1]
            env[k] = v

smtp_user = env.get("SMTP_USER", "")
smtp_pass = env.get("SMTP_PASS", "")
smtp_host = env.get("SMTP_HOST", "smtp.gmail.com")
smtp_port = env.get("SMTP_PORT", "465")
smtp_secure = env.get("SMTP_SECURE", "true")
smtp_from = env.get("SMTP_FROM", '"VIT Chennai Carpool" <vitcarpool.app@gmail.com>')

vapid_public = env.get("VAPID_PUBLIC_KEY", "")
vapid_private = env.get("VAPID_PRIVATE_KEY", "")
vapid_subject = env.get("VAPID_SUBJECT", "mailto:vitcarpool.app@gmail.com")

if not smtp_user or not smtp_pass or not vapid_public or not vapid_private:
    raise ValueError("Missing critical credentials in local .env")

# Construct the remote python script that updates files securely on EC2
remote_payload = {
    "smtp_user": smtp_user,
    "smtp_pass": smtp_pass,
    "smtp_host": smtp_host,
    "smtp_port": smtp_port,
    "smtp_secure": smtp_secure,
    "smtp_from": smtp_from,
    "vapid_public": vapid_public,
    "vapid_private": vapid_private,
    "vapid_subject": vapid_subject,
}

payload_b64 = base64.b64encode(json.dumps(remote_payload).encode("utf-8")).decode("ascii")

remote_script = f'''
import os, sys, shutil, json, base64, subprocess

b64_payload = "{payload_b64}"
data = json.loads(base64.b64decode(b64_payload).decode("utf-8"))

app_dir = "/opt/vit-carpool"
env_file = os.path.join(app_dir, ".env.production")
caddy_file = os.path.join(app_dir, "Caddyfile")
compose_file = os.path.join(app_dir, "docker-compose.yml")

# 1. Backups
shutil.copy2(env_file, env_file + ".bak_stage5c")
shutil.copy2(caddy_file, caddy_file + ".bak_stage5c")
shutil.copy2(compose_file, compose_file + ".bak_stage5c")
print("BACKUP_SUCCESS")

# 2. Update .env.production
with open(env_file, "r") as f:
    lines = f.readlines()

new_lines = []
existing_keys = set()
for line in lines:
    stripped = line.strip()
    if "=" in stripped and not stripped.startswith("#"):
        k = stripped.split("=", 1)[0].strip()
        existing_keys.add(k)
        if k == "SMTP_USER":
            new_lines.append(f"SMTP_USER={{data['smtp_user']}}\\n")
        elif k == "SMTP_PASS":
            new_lines.append(f"SMTP_PASS=\\"{{data['smtp_pass']}}\\"\\n")
        elif k == "SMTP_HOST":
            new_lines.append(f"SMTP_HOST={{data['smtp_host']}}\\n")
        elif k == "SMTP_PORT":
            new_lines.append(f"SMTP_PORT={{data['smtp_port']}}\\n")
        elif k == "SMTP_SECURE":
            new_lines.append(f"SMTP_SECURE={{data['smtp_secure']}}\\n")
        elif k == "SMTP_FROM":
            new_lines.append(f"SMTP_FROM=\\"{{data['smtp_from']}}\\"\\n")
        elif k == "CORS_ORIGIN":
            # Add HTTPS origins
            orig = stripped.split("=", 1)[1].strip()
            extra = ",https://localhost,https://127.0.0.1,https://localhost:8443,https://127.0.0.1:8443"
            if "https://localhost:8443" not in orig:
                orig += extra
            new_lines.append(f"CORS_ORIGIN={{orig}}\\n")
        else:
            new_lines.append(line)
    else:
        new_lines.append(line)

# Add VAPID keys if not present
if "VAPID_PUBLIC_KEY" not in existing_keys:
    new_lines.append("\\n# Web Push / VAPID\\n")
    new_lines.append(f"VAPID_PUBLIC_KEY={{data['vapid_public']}}\\n")
    new_lines.append(f"VAPID_PRIVATE_KEY={{data['vapid_private']}}\\n")
    new_lines.append(f"VAPID_SUBJECT=\\"{{data['vapid_subject']}}\\"\\n")
else:
    # Update if already present
    pass

with open(env_file, "w") as f:
    f.writelines(new_lines)

os.chmod(env_file, 0o600)
print("ENV_UPDATED_PERMS_0600")

# 3. Update Caddyfile with internal TLS
caddy_content = """# Edge Reverse Proxy for Staging with Private HTTPS (Caddy tls internal)
{{
    admin off
}}

https://localhost:443, https://127.0.0.1:443 {{
    tls internal
    encode zstd gzip

    @api_routes path /api* /health /uploads*
    handle @api_routes {{
        reverse_proxy api:3000
    }}

    @websocket_routes path /socket.io* /tracking*
    handle @websocket_routes {{
        reverse_proxy api:3000
    }}

    handle {{
        reverse_proxy web:8080
    }}
}}

http://localhost:80, http://127.0.0.1:80 {{
    encode zstd gzip

    @api_routes path /api* /health /uploads*
    handle @api_routes {{
        reverse_proxy api:3000
    }}

    @websocket_routes path /socket.io* /tracking*
    handle @websocket_routes {{
        reverse_proxy api:3000
    }}

    handle {{
        reverse_proxy web:8080
    }}
}}
"""

with open(caddy_file, "w") as f:
    f.write(caddy_content)
print("CADDYFILE_UPDATED")

# 4. Update docker-compose.yml to expose 127.0.0.1:443:443 on caddy
with open(compose_file, "r") as f:
    compose_text = f.read()

if "127.0.0.1:443:443" not in compose_text:
    compose_text = compose_text.replace(
        '- "127.0.0.1:80:80"',
        '- "127.0.0.1:80:80"\\n      - "127.0.0.1:443:443"'
    )
    with open(compose_file, "w") as f:
        f.write(compose_text)
    print("DOCKER_COMPOSE_UPDATED")
else:
    print("DOCKER_COMPOSE_ALREADY_CONFIGURED")

print("CONFIG_APPLY_SUCCESS")
'''

b64_remote = base64.b64encode(remote_script.encode("utf-8")).decode("ascii")

cmds = [
    f"python3 -c \"import base64; exec(base64.b64decode('{b64_remote}').decode('utf-8'))\""
]

print("Applying configuration updates to EC2...")
res = run_ec2_cmd(cmds)
print("STATUS:", res["Status"])
print("STDOUT:\n", res["Stdout"])
if res.get("Stderr"):
    print("STDERR:\n", res["Stderr"])
