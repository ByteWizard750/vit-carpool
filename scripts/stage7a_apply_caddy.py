import boto3
import os
import re
import subprocess
import sys

def main():
    print("STEP 1: Backups")
    subprocess.run(["cp", "-f", "/opt/vit-carpool/Caddyfile", "/opt/vit-carpool/Caddyfile.bak"], check=True)
    subprocess.run(["cp", "-f", "/opt/vit-carpool/docker-compose.yml", "/opt/vit-carpool/docker-compose.yml.bak"], check=True)
    print("BACKUPS_CREATED")

    print("STEP 2: Retrieve secret in-memory from SSM")
    ssm = boto3.client("ssm", region_name="ap-southeast-2")
    p = ssm.get_parameter(Name="/vit-carpool/production/CLOUDFRONT_ORIGIN_SECRET", WithDecryption=True)
    secret_val = p["Parameter"]["Value"]
    print(f"SECRET_RETRIEVED: length={len(secret_val)}")

    print("STEP 3: Update .env.production")
    env_path = "/opt/vit-carpool/.env.production"
    with open(env_path, "r") as f:
        env_content = f.read()

    prefix = "CLOUDFRONT_ORIGIN_SECRET="
    if prefix in env_content:
        new_env = re.sub(r"CLOUDFRONT_ORIGIN_SECRET=.*", f"{prefix}{secret_val}", env_content)
    else:
        new_env = env_content.rstrip() + f"\n{prefix}{secret_val}\n"

    with open(env_path, "w") as f:
        f.write(new_env)
    os.chmod(env_path, 0o600)
    print("ENV_UPDATED_CHMOD_600")

    print("STEP 4: Write tightened Caddyfile")
    caddyfile_content = """{
    admin off
}

:80 {
    encode zstd gzip

    # 1. Local/Internal Health Check:
    # Strictly pinned to local loopback and the exact observed Docker bridge gateway IP to /health
    @local_health {
        remote_ip 127.0.0.1 ::1 172.18.0.1/32
        path /health
    }

    # 2. Legitimate CloudFront Ingress:
    # Requires the exact 256-bit secret header injected by CloudFront
    @from_cloudfront {
        header X-Origin-Verify "{$CLOUDFRONT_ORIGIN_SECRET}"
    }

    # Route 1: Local health checks bypass header validation
    handle @local_health {
        reverse_proxy api:3000
    }

    # Route 2: Authenticated CloudFront requests
    handle @from_cloudfront {
        # Dynamic REST API, health, and upload endpoints
        @api_routes path /api* /health /uploads*
        handle @api_routes {
            reverse_proxy api:3000
        }

        # Real-time WebSocket and GPS tracking endpoints
        @websocket_routes path /socket.io* /tracking*
        handle @websocket_routes {
            reverse_proxy api:3000
        }

        # Frontend SPA
        handle {
            reverse_proxy web:8080
        }
    }

    # Route 3: Default Fallback - Rejects all direct origin queries lacking the secret
    handle {
        respond "Direct origin access forbidden" 403
    }
}
"""
    with open("/opt/vit-carpool/Caddyfile", "w") as f:
        f.write(caddyfile_content)
    print("CADDYFILE_WRITTEN")

    print("STEP 5: Update docker-compose.yml")
    with open("/opt/vit-carpool/docker-compose.yml", "r") as f:
        dc = f.read()

    # In caddy service, update ports to "80:80" and add env_file if missing
    old_ports_block = '    ports:\n      - "127.0.0.1:80:80"\n      - "127.0.0.1:443:443"'
    new_ports_block = '    ports:\n      - "80:80"\n    env_file:\n      - .env.production'
    
    if old_ports_block in dc:
        dc = dc.replace(old_ports_block, new_ports_block)
    else:
        # Fallback regex
        dc = re.sub(
            r'ports:\s+- "127\.0\.0\.1:80:80"(\s+- "127\.0\.0\.1:443:443")?',
            'ports:\n      - "80:80"\n    env_file:\n      - .env.production',
            dc
        )

    with open("/opt/vit-carpool/docker-compose.yml", "w") as f:
        f.write(dc)
    print("DOCKER_COMPOSE_UPDATED")

    print("STEP 6: Validate Caddy configuration inside container")
    val = subprocess.run(
        ["docker", "exec", "vit_carpool_caddy", "caddy", "validate", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"],
        capture_output=True,
        text=True
    )
    print("VALIDATION_OUTPUT:", val.stdout.strip())
    if val.returncode != 0:
        print("VALIDATION_ERROR:", val.stderr)
        sys.exit(1)

    print("STEP 7: Restart Caddy via Docker Compose")
    up = subprocess.run(
        ["docker", "compose", "-f", "/opt/vit-carpool/docker-compose.yml", "up", "-d", "--no-deps", "caddy"],
        capture_output=True,
        text=True
    )
    print("DOCKER_COMPOSE_UP:", up.stdout.strip(), up.stderr.strip())

    print("STEP 8: Verify container status")
    ps = subprocess.run(
        ["docker", "ps", "--filter", "name=vit_carpool_caddy", "--format", "{{.Names}} | {{.Status}} | {{.Ports}}"],
        capture_output=True,
        text=True
    )
    print("CADDY_CONTAINER_PS:", ps.stdout.strip())

if __name__ == "__main__":
    main()

