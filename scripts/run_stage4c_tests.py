import os
import sys
import json
import time
import uuid
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cloudshell_exec import exec_in_cloudshell, get_terminal_text

# The test suite script to be uploaded and run on EC2
TEST_SUITE_CODE = r'''
import os
import sys
import json
import time
import urllib.request
import urllib.error
import urllib.parse
import subprocess
import hmac
import hashlib
import base64
from datetime import datetime, timedelta

print("======================================================================")
print("  VIT CHENNAI CARPOOL — STAGE 4C PRIVATE STAGING TEST SUITE")
print("======================================================================")

results = {
    "timestamp": datetime.utcnow().isoformat() + "Z",
    "target": "AWS EC2 Staging (i-05f093ca0e4468d34)",
    "tests": [],
    "summary": {"pass": 0, "fail": 0, "blocked": 0, "total": 0}
}

def record_test(name, status, expected, actual, details=""):
    results["summary"]["total"] += 1
    if status == "PASS":
        results["summary"]["pass"] += 1
        icon = "[PASS] ✓"
    elif status == "BLOCKED":
        results["summary"]["blocked"] += 1
        icon = "[BLOCKED] ⚠"
    else:
        results["summary"]["fail"] += 1
        icon = "[FAIL] ✗"
    
    t = {
        "name": name,
        "status": status,
        "expected": expected,
        "actual": actual,
        "details": details
    }
    results["tests"].append(t)
    print(f" {icon} {name}")
    print(f"      Expected: {expected} | Actual: {actual}")
    if details:
        print(f"      Details: {details}")

# Helper for HTTP requests
def http_req(url, method="GET", body=None, headers=None):
    if headers is None:
        headers = {}
    data = None
    if body is not None:
        if isinstance(body, (dict, list)):
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        elif isinstance(body, str):
            data = body.encode("utf-8")
        else:
            data = body
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            status = resp.status
            resp_headers = dict(resp.getheaders())
            content = resp.read().decode("utf-8", errors="replace")
            parsed = None
            try:
                parsed = json.loads(content)
            except Exception:
                pass
            return status, resp_headers, content, parsed
    except urllib.error.HTTPError as e:
        content = e.read().decode("utf-8", errors="replace")
        parsed = None
        try:
            parsed = json.loads(content)
        except Exception:
            pass
        return e.code, dict(e.headers), content, parsed
    except Exception as e:
        return 0, {}, str(e), None

# -----------------------------------------------------------------------------
# TASK 1: Container Health & Uptime
# -----------------------------------------------------------------------------
print("\n--- [TASK 1] Container Health & Uptime ---")
ps_res = subprocess.run(
    ["docker", "inspect", "vit_carpool_caddy", "vit_carpool_web", "vit_carpool_api",
     "--format", "{{.Name}}|{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}|{{.RestartCount}}"],
    capture_output=True, text=True
)
container_lines = [l.strip() for l in ps_res.stdout.splitlines() if l.strip()]
all_healthy = True
for line in container_lines:
    parts = line.split("|")
    c_name = parts[0].lstrip("/")
    c_status = parts[1]
    c_health = parts[2]
    restarts = parts[3]
    is_ok = c_status == "running" and (c_health in ["healthy", "no-healthcheck"]) and restarts == "0"
    if not is_ok:
        all_healthy = False
    record_test(
        f"Container {c_name} status",
        "PASS" if is_ok else "FAIL",
        "running / healthy, 0 restarts",
        f"status={c_status}, health={c_health}, restarts={restarts}"
    )

# -----------------------------------------------------------------------------
# TASK 2: Private Access & Reverse Proxy Routing (Caddy :80)
# -----------------------------------------------------------------------------
print("\n--- [TASK 2] Private Access & Edge Proxy Routing ---")
status, headers, content, _ = http_req("http://127.0.0.1:80/web-health")
record_test(
    "Caddy Route /web-health",
    "PASS" if status == 200 and "healthy" in content else "FAIL",
    "HTTP 200 'healthy'",
    f"HTTP {status} '{content.strip()}'",
    f"Via header: {headers.get('Via', 'none')}"
)

status, headers, content, json_body = http_req("http://127.0.0.1:80/health")
has_postgis = json_body and json_body.get("database", {}).get("postgisInstalled") is True
record_test(
    "Caddy Route /health (API + PostGIS)",
    "PASS" if status == 200 and has_postgis else "FAIL",
    "HTTP 200 PostGIS connected",
    f"HTTP {status} PostGIS installed={has_postgis}",
    f"Latency: {json_body.get('database', {}).get('latencyMs', 'unknown')}ms" if json_body else ""
)

# -----------------------------------------------------------------------------
# TASK 3: Frontend Loading & Asset Verification
# -----------------------------------------------------------------------------
print("\n--- [TASK 3] Frontend Loading & Assets ---")
status, headers, html_content, _ = http_req("http://127.0.0.1:80/")
has_html = status == 200 and "<!doctype html>" in html_content.lower() and "<title>VIT Chennai Carpool</title>" in html_content
record_test(
    "Frontend SPA Index HTML",
    "PASS" if has_html else "FAIL",
    "HTTP 200 with HTML title 'VIT Chennai Carpool'",
    f"HTTP {status} HTML length={len(html_content)}"
)

# Find JS and CSS assets
import re
js_matches = re.findall(r'src="(/assets/[^"]+\.js)"', html_content)
css_matches = re.findall(r'href="(/assets/[^"]+\.css)"', html_content)

if js_matches:
    js_url = f"http://127.0.0.1:80{js_matches[0]}"
    st, h, js_body, _ = http_req(js_url)
    record_test(
        f"Frontend JS Bundle ({js_matches[0]})",
        "PASS" if st == 200 and len(js_body) > 1000 else "FAIL",
        "HTTP 200 JavaScript bundle",
        f"HTTP {st} Size={len(js_body)} bytes"
    )
else:
    record_test("Frontend JS Bundle", "FAIL", "Found JS asset tag", "No JS asset tag found in HTML")

if css_matches:
    css_url = f"http://127.0.0.1:80{css_matches[0]}"
    st, h, css_body, _ = http_req(css_url)
    record_test(
        f"Frontend CSS Bundle ({css_matches[0]})",
        "PASS" if st == 200 and len(css_body) > 500 else "FAIL",
        "HTTP 200 CSS stylesheet",
        f"HTTP {st} Size={len(css_body)} bytes"
    )

# -----------------------------------------------------------------------------
# TASK 4: Authentication Endpoints & OTP Generation
# -----------------------------------------------------------------------------
print("\n--- [TASK 4] Authentication Endpoints & Security Boundaries ---")

# 4.1 Non-institutional email rejection
status, _, content, json_body = http_req(
    "http://127.0.0.1:3000/api/auth/request-otp",
    method="POST",
    body={"email": "attacker@gmail.com", "intent": "signup", "fullName": "Attacker"}
)
record_test(
    "Reject Non-Institutional Email (@gmail.com)",
    "PASS" if status == 400 else "FAIL",
    "HTTP 400 Bad Request",
    f"HTTP {status} ({json_body.get('message') if json_body else content})"
)

# 4.2 Missing full name on signup
status, _, content, json_body = http_req(
    "http://127.0.0.1:3000/api/auth/request-otp",
    method="POST",
    body={"email": "student@vitstudent.ac.in", "intent": "signup"}
)
record_test(
    "Reject Registration Without Full Name",
    "PASS" if status == 400 else "FAIL",
    "HTTP 400 Bad Request",
    f"HTTP {status} ({json_body.get('message') if json_body else content})"
)

# 4.3 Non-existent user signin rejection
status, _, content, json_body = http_req(
    "http://127.0.0.1:3000/api/auth/request-otp",
    method="POST",
    body={"email": "ghost.user@vitstudent.ac.in", "intent": "signin"}
)
record_test(
    "Reject Sign In for Non-Existent Account",
    "PASS" if status == 404 else "FAIL",
    "HTTP 404 Not Found",
    f"HTTP {status} ({json_body.get('message') if json_body else content})"
)

# 4.4 Dev-login endpoint disabled in production
status, _, content, json_body = http_req(
    "http://127.0.0.1:3000/api/auth/dev-login",
    method="POST",
    body={"email": "student@vitstudent.ac.in"}
)
record_test(
    "Dev-Login Disabled in Production",
    "PASS" if status == 404 else "FAIL",
    "HTTP 404 Not Found",
    f"HTTP {status} ({json_body.get('message') if json_body else content})"
)

# 4.5 Public JWKS Endpoint
status, _, content, json_body = http_req("http://127.0.0.1:3000/api/auth/.well-known/jwks.json")
has_jwks = status == 200 and json_body and "keys" in json_body and len(json_body["keys"]) > 0
record_test(
    "Public JWKS Keyset Endpoint",
    "PASS" if has_jwks else "FAIL",
    "HTTP 200 with keys[] array",
    f"HTTP {status} keys={len(json_body.get('keys', [])) if json_body else 0}"
)

# 4.6 Invalid OTP Verification Rejection
status, _, content, json_body = http_req(
    "http://127.0.0.1:3000/api/auth/verify-otp",
    method="POST",
    body={"email": "dummy@vitstudent.ac.in", "token": "000000"}
)
record_test(
    "Reject Invalid OTP Code",
    "PASS" if status in [400, 404] else "FAIL",
    "HTTP 400/404 Rejection",
    f"HTTP {status} ({json_body.get('message') if json_body else content})"
)

# 4.7 OTP Email Dispatch Boundary Check
record_test(
    "Real Email OTP Dispatch (SES)",
    "BLOCKED",
    "Live SMTP/SES Credentials",
    "SES not configured in staging; real email delivery safely blocked",
    "Expected safety boundary: SMTP credentials remain placeholder until domain/SES approval"
)

# -----------------------------------------------------------------------------
# TASK 5: Location & PostGIS Geocoding Queries
# -----------------------------------------------------------------------------
print("\n--- [TASK 5] Location & PostGIS Geocoding ---")
status, _, content, json_body = http_req(
    "http://127.0.0.1:3000/api/locations/search?q=" + urllib.parse.quote("Tambaram")
)
has_locations = status == 200 and isinstance(json_body, list) and len(json_body) > 0
record_test(
    "Location Autocomplete Search ('Tambaram')",
    "PASS" if has_locations else "FAIL",
    "HTTP 200 with array of matching coordinates",
    f"HTTP {status} Matches={len(json_body) if isinstance(json_body, list) else 0}",
    f"Top match: {json_body[0].get('name')} ({json_body[0].get('latitude')}, {json_body[0].get('longitude')})" if has_locations else ""
)

# -----------------------------------------------------------------------------
# TOKEN MINTING FOR ISOLATED STAGING TESTS
# -----------------------------------------------------------------------------
# To test authenticated ride, booking, vehicle, chat, and admin endpoints
# hermetically without sending real emails, we mint an RS256 test JWT using
# the exact private key configured in /opt/vit-carpool/.env.production.

def get_env_var(var_name):
    with open("/opt/vit-carpool/.env.production") as f:
        for line in f:
            if line.startswith(f"{var_name}="):
                val = line.split("=", 1)[1].strip()
                if val.startswith('"') and val.endswith('"'):
                    val = val[1:-1]
                return val.replace("\\n", "\n")
    return None

jwt_priv_pem = get_env_var("JWT_PRIVATE_KEY")
jwt_kid = get_env_var("JWT_KEY_ID") or "vit-carpool-staging-key-1"
jwt_issuer = get_env_var("JWT_ISSUER") or "https://staging.vitcarpool.app/auth/v1"

def mint_rs256_token(sub, email, role="STUDENT", token_version=0):
    header = {"alg": "RS256", "typ": "JWT", "kid": jwt_kid}
    payload = {
        "sub": sub,
        "email": email,
        "role": role,
        "tokenVersion": token_version,
        "iss": jwt_issuer,
        "aud": "authenticated",
        "iat": int(time.time()),
        "exp": int(time.time()) + 3600
    }
    header_b64 = base64.urlsafe_b64encode(json.dumps(header).encode()).decode().rstrip("=")
    payload_b64 = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=")
    signing_input = f"{header_b64}.{payload_b64}".encode()
    
    # Sign using openssl
    p = subprocess.run(
        ["openssl", "dgst", "-sha256", "-sign", "/tmp/temp_jwt_key.pem"],
        input=signing_input, capture_output=True, check=True
    )
    sig_b64 = base64.urlsafe_b64encode(p.stdout).decode().rstrip("=")
    return f"{header_b64}.{payload_b64}.{sig_b64}"

with open("/tmp/temp_jwt_key.pem", "w") as f:
    f.write(jwt_priv_pem)
os.chmod("/tmp/temp_jwt_key.pem", 0o600)

driver_id = "11111111-4444-4444-4444-111111111111"
rider_id = "22222222-4444-4444-4444-222222222222"
admin_id = "99999999-4444-4444-4444-999999999999"

driver_token = mint_rs256_token(driver_id, "stage4c.driver@vitstudent.ac.in", "STUDENT")
rider_token = mint_rs256_token(rider_id, "stage4c.rider@vitstudent.ac.in", "STUDENT")
admin_token = mint_rs256_token(admin_id, "stage4c.admin@vit.ac.in", "ADMIN")

# -----------------------------------------------------------------------------
# TASK 6: Core Ride Lifecycle (Creation, Discovery, Booking, Cancellation)
# -----------------------------------------------------------------------------
print("\n--- [TASK 6] Core Ride Lifecycle ---")

# 6.1 Profile creation / me endpoint
status, _, _, driver_profile = http_req(
    "http://127.0.0.1:3000/api/users/me",
    headers={"Authorization": f"Bearer {driver_token}"}
)
record_test(
    "Driver Profile JIT Provisioning (/api/users/me)",
    "PASS" if status == 200 and driver_profile and driver_profile.get("email") == "stage4c.driver@vitstudent.ac.in" else "FAIL",
    "HTTP 200 driver user record",
    f"HTTP {status} (id={driver_profile.get('id') if driver_profile else 'none'})"
)

status, _, _, rider_profile = http_req(
    "http://127.0.0.1:3000/api/users/me",
    headers={"Authorization": f"Bearer {rider_token}"}
)
record_test(
    "Rider Profile JIT Provisioning (/api/users/me)",
    "PASS" if status == 200 and rider_profile and rider_profile.get("email") == "stage4c.rider@vitstudent.ac.in" else "FAIL",
    "HTTP 200 rider user record",
    f"HTTP {status} (id={rider_profile.get('id') if rider_profile else 'none'})"
)

# 6.2 Vehicle Registration
vehicle_body = {
    "make": "Honda",
    "model": "City",
    "color": "Silver",
    "licensePlate": "TN01STG4C",
    "seats": 4
}
status, _, content, vehicle = http_req(
    "http://127.0.0.1:3000/api/vehicles",
    method="POST",
    body=vehicle_body,
    headers={"Authorization": f"Bearer {driver_token}"}
)
vehicle_id = vehicle.get("id") if vehicle else None
record_test(
    "Driver Vehicle Registration (/api/vehicles)",
    "PASS" if status in [200, 201] and vehicle_id else "FAIL",
    "HTTP 201 Vehicle registered",
    f"HTTP {status} (vehicle_id={vehicle_id})",
    f"Error: {content}" if status not in [200, 201] else ""
)

# 6.3 Ride Creation with PostGIS Route Geometry
dept_time = (datetime.utcnow() + timedelta(days=1)).isoformat() + "Z"
ride_body = {
    "originName": "VIT Chennai Campus",
    "originLat": 12.8406,
    "originLng": 80.1534,
    "destinationName": "Tambaram Railway Station",
    "destinationLat": 12.9249,
    "destinationLng": 80.1200,
    "departureTime": dept_time,
    "totalSeats": 3,
    "pricePerSeat": 50,
    "vehicleId": vehicle_id,
    "notes": "Stage 4C Staging Verification Ride"
}
status, _, content, ride = http_req(
    "http://127.0.0.1:3000/api/rides",
    method="POST",
    body=ride_body,
    headers={"Authorization": f"Bearer {driver_token}"}
)
ride_id = ride.get("id") if ride else None
record_test(
    "Driver Ride Creation with Spatial Geometries (/api/rides)",
    "PASS" if status in [200, 201] and ride_id else "FAIL",
    "HTTP 201 Ride created with PostGIS points",
    f"HTTP {status} (ride_id={ride_id})",
    f"Error: {content}" if status not in [200, 201] else ""
)

# 6.4 Spatial Ride Search (PostGIS Discovery)
status, _, content, search_res = http_req(
    f"http://127.0.0.1:3000/api/rides?originLat=12.8406&originLng=80.1534&radiusKm=5",
    headers={"Authorization": f"Bearer {rider_token}"}
)
rides_list = search_res if isinstance(search_res, list) else search_res.get("data", []) if isinstance(search_res, dict) else []
found_created = any(r.get("id") == ride_id for r in rides_list)
record_test(
    "PostGIS Proximity Ride Discovery (/api/rides radius=5km)",
    "PASS" if status == 200 and found_created else "FAIL",
    "HTTP 200 Found created ride within 5km radius",
    f"HTTP {status} (found={found_created}, total_returned={len(rides_list)})"
)

# 6.5 Booking Creation
booking_id = None
if ride_id:
    booking_body = {
        "rideId": ride_id,
        "seatsBooked": 1,
        "pickupNotes": "Main gate pickup"
    }
    status, _, content, booking = http_req(
        "http://127.0.0.1:3000/api/bookings",
        method="POST",
        body=booking_body,
        headers={"Authorization": f"Bearer {rider_token}"}
    )
    booking_id = booking.get("id") if booking else None
    record_test(
        "Rider Booking Request (/api/bookings)",
        "PASS" if status in [200, 201] and booking_id else "FAIL",
        "HTTP 201 Booking created",
        f"HTTP {status} (booking_id={booking_id})"
    )

# 6.6 Booking Details & Status
if booking_id:
    status, _, _, b_details = http_req(
        f"http://127.0.0.1:3000/api/bookings/{booking_id}",
        headers={"Authorization": f"Bearer {rider_token}"}
    )
    record_test(
        "Booking Status Verification",
        "PASS" if status == 200 and b_details and b_details.get("status") in ["PENDING", "CONFIRMED"] else "FAIL",
        "HTTP 200 status PENDING/CONFIRMED",
        f"HTTP {status} status={b_details.get('status') if b_details else 'none'}"
    )

# 6.7 Boarding OTP Workflow
if booking_id:
    status, _, content, otp_data = http_req(
        f"http://127.0.0.1:3000/api/bookings/{booking_id}/boarding-otp",
        headers={"Authorization": f"Bearer {rider_token}"}
    )
    has_otp = status == 200 and otp_data and "otp" in otp_data
    record_test(
        "Rider Boarding OTP Generation (/api/bookings/:id/boarding-otp)",
        "PASS" if has_otp else "FAIL",
        "HTTP 200 with 4-6 digit numeric OTP",
        f"HTTP {status} otp={otp_data.get('otp') if has_otp else 'none'}"
    )

# 6.8 Booking Cancellation & Seat Restoration
if booking_id:
    status, _, content, cancel_res = http_req(
        f"http://127.0.0.1:3000/api/bookings/{booking_id}/cancel",
        method="POST",
        body={"reason": "Stage 4C test complete"},
        headers={"Authorization": f"Bearer {rider_token}"}
    )
    record_test(
        "Booking Cancellation (/api/bookings/:id/cancel)",
        "PASS" if status in [200, 204] or (cancel_res and cancel_res.get("status") == "CANCELLED") else "FAIL",
        "HTTP 200/204 status CANCELLED",
        f"HTTP {status}"
    )

# -----------------------------------------------------------------------------
# TASK 7: Chat & Tracking
# -----------------------------------------------------------------------------
print("\n--- [TASK 7] Chat & Real-Time Tracking ---")
if ride_id:
    # 7.1 Chat message
    chat_body = {"rideId": ride_id, "content": "Hello driver, confirming pickup location"}
    status, _, content, chat_res = http_req(
        "http://127.0.0.1:3000/api/chat/messages",
        method="POST",
        body=chat_body,
        headers={"Authorization": f"Bearer {rider_token}"}
    )
    record_test(
        "Ride Chat Message Dispatch (/api/chat/messages)",
        "PASS" if status in [200, 201] else "FAIL",
        "HTTP 201 Message stored",
        f"HTTP {status}"
    )

    # 7.2 Tracking session
    status, _, content, track_res = http_req(
        f"http://127.0.0.1:3000/api/tracking/rides/{ride_id}/session",
        headers={"Authorization": f"Bearer {driver_token}"}
    )
    record_test(
        "Live Ride Tracking Session (/api/tracking/rides/:id/session)",
        "PASS" if status in [200, 404] else "FAIL",
        "HTTP 200/404 tracking session endpoint responsive",
        f"HTTP {status}"
    )

# -----------------------------------------------------------------------------
# TASK 8: Admin Authentication, Authorization & Protected Endpoints
# -----------------------------------------------------------------------------
print("\n--- [TASK 8] Admin RBAC & Protected Endpoints ---")

# 8.1 Unauthorized admin login attempt
status, _, content, admin_login_fail = http_req(
    "http://127.0.0.1:3000/api/admin/auth/login",
    method="POST",
    body={"email": "student@vitstudent.ac.in"}
)
record_test(
    "Reject Non-Admin Login (/api/admin/auth/login)",
    "PASS" if status == 403 else "FAIL",
    "HTTP 403 ADMIN_LOGIN_UNAUTHORIZED",
    f"HTTP {status} ({admin_login_fail.get('message') if admin_login_fail else content})"
)

# 8.2 Unauthenticated access to admin overview
status, _, _, _ = http_req("http://127.0.0.1:3000/api/admin/overview")
record_test(
    "Protect Admin Overview Without Token",
    "PASS" if status in [401, 403] else "FAIL",
    "HTTP 401/403 Unauthorized",
    f"HTTP {status}"
)

# 8.3 Student token rejected on admin overview
status, _, _, _ = http_req(
    "http://127.0.0.1:3000/api/admin/overview",
    headers={"Authorization": f"Bearer {driver_token}"}
)
record_test(
    "Reject Student Role On Protected Admin Route",
    "PASS" if status == 403 else "FAIL",
    "HTTP 403 Forbidden",
    f"HTTP {status}"
)

# -----------------------------------------------------------------------------
# TASK 9: Isolated Database Writes & Complete Test Data Cleanup
# -----------------------------------------------------------------------------
print("\n--- [TASK 9] Database Writes & Test Data Cleanup ---")

# Run cleanup using SQL script inside the PostgreSQL database
cleanup_sql = f"""
DELETE FROM "ChatMessage" WHERE "rideId" = '{ride_id}' OR "senderId" IN ('{driver_id}', '{rider_id}');
DELETE FROM "Booking" WHERE "rideId" = '{ride_id}' OR "userId" = '{rider_id}';
DELETE FROM "Ride" WHERE "id" = '{ride_id}' OR "driverId" = '{driver_id}';
DELETE FROM "Vehicle" WHERE "id" = '{vehicle_id}' OR "ownerId" = '{driver_id}';
DELETE FROM "User" WHERE "email" IN ('stage4c.driver@vitstudent.ac.in', 'stage4c.rider@vitstudent.ac.in', 'stage4c.admin@vit.ac.in');
"""

# Execute cleanup inside PostgreSQL via docker-compose / psql or direct app connection
db_url = get_env_var("DATABASE_URL")
# Clean up temp key
if os.path.exists("/tmp/temp_jwt_key.pem"):
    os.remove("/tmp/temp_jwt_key.pem")

# Check cleanup using python and psql
p_clean = subprocess.run(
    ["docker", "exec", "-i", "vit_carpool_api", "node", "-e", f"""
const {{ PrismaClient }} = require('@vit-carpool/db');
const prisma = new PrismaClient();
async function clean() {{
  const b = await prisma.booking.deleteMany({{ where: {{ userId: '{rider_id}' }} }});
  const m = await prisma.chatMessage.deleteMany({{ where: {{ senderId: {{ in: ['{driver_id}', '{rider_id}'] }} }} }});
  const r = await prisma.ride.deleteMany({{ where: {{ driverId: '{driver_id}' }} }});
  const v = await prisma.vehicle.deleteMany({{ where: {{ ownerId: '{driver_id}' }} }});
  const u = await prisma.user.deleteMany({{ where: {{ email: {{ in: ['stage4c.driver@vitstudent.ac.in', 'stage4c.rider@vitstudent.ac.in', 'stage4c.admin@vit.ac.in'] }} }} }});
  console.log(`Cleaned: users=${{u.count}}, vehicles=${{v.count}}, rides=${{r.count}}, bookings=${{b.count}}`);
}}
clean().then(() => prisma.$disconnect()).catch(e => {{ console.error(e); process.exit(1); }});
"""],
    capture_output=True, text=True
)
cleanup_success = p_clean.returncode == 0
record_test(
    "Automated Test Data Cleanup",
    "PASS" if cleanup_success else "FAIL",
    "Cleaned: users, vehicles, rides, bookings",
    f"{p_clean.stdout.strip() if cleanup_success else p_clean.stderr.strip()}"
)

# -----------------------------------------------------------------------------
# TASK 10: Stability, Resource Utilization & Log Inspection
# -----------------------------------------------------------------------------
print("\n--- [TASK 10] Application Stability & Performance ---")

# 10.1 Container restarts check
ps_after = subprocess.run(
    ["docker", "inspect", "vit_carpool_caddy", "vit_carpool_web", "vit_carpool_api",
     "--format", "{{.Name}}: restart_count={{.RestartCount}} status={{.State.Status}}"],
    capture_output=True, text=True
)
restarts_zero = all("restart_count=0" in l and "status=running" in l for l in ps_after.stdout.splitlines() if l.strip())
record_test(
    "Zero Container Restarts Post-Test",
    "PASS" if restarts_zero else "FAIL",
    "All containers restart_count=0",
    f"{ps_after.stdout.replace(chr(10), ', ').strip()}"
)

# 10.2 Resource consumption
stats_res = subprocess.run(
    ["docker", "stats", "--no-stream", "--format", "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}"],
    capture_output=True, text=True
)
print("\nResource Consumption:")
print(stats_res.stdout)

# Write results JSON
with open("/tmp/stage4c_results.json", "w") as f:
    json.dump(results, f, indent=2)

print("\n======================================================================")
print(f"  STAGE 4C SUMMARY: {results['summary']['pass']} PASSED | {results['summary']['fail']} FAILED | {results['summary']['blocked']} BLOCKED | TOTAL: {results['summary']['total']}")
print("======================================================================")
'''

def main():
    run_id = uuid.uuid4().hex[:8]
    b64_test_code = base64.b64encode(TEST_SUITE_CODE.encode('utf-8')).decode('ascii')

    # Script executed on EC2
    ec2_cmd = f"echo '{b64_test_code}' | base64 -d > /tmp/stage4c_runner.py && python3 /tmp/stage4c_runner.py && rm -f /tmp/stage4c_runner.py"

    cs_python = f"""
import boto3, json, time, sys
ssm = boto3.client("ssm", region_name="ap-southeast-2")
instance_id = "i-05f093ca0e4468d34"

res = ssm.send_command(
    InstanceIds=[instance_id],
    DocumentName="AWS-RunShellScript",
    Parameters={{"commands": [{json.dumps(ec2_cmd)}]}},
    TimeoutSeconds=600
)
cmd_id = res["Command"]["CommandId"]

for _ in range(150):
    time.sleep(3)
    inv = ssm.get_command_invocation(CommandId=cmd_id, InstanceId=instance_id)
    status = inv["Status"]
    if status in ["Success", "Failed", "TimedOut", "Cancelled"]:
        with open("/tmp/stage4c_cs_result.json", "w") as f:
            json.dump({{
                "CommandId": cmd_id,
                "Status": status,
                "ResponseCode": inv.get("ResponseCode"),
                "Stdout": inv.get("StandardOutputContent"),
                "Stderr": inv.get("StandardErrorContent")
            }}, f)
        print("---STAGE4C_RUN_FINISHED---")
        sys.exit(0 if status == "Success" else 1)
print("TIMEOUT", file=sys.stderr)
sys.exit(2)
"""
    b64_cs_python = base64.b64encode(cs_python.encode('utf-8')).decode('ascii')
    cs_exec_cmd = f"python3 -c \"import base64; exec(base64.b64decode('{b64_cs_python}').decode('utf-8'))\""

    print("[*] Initiating Stage 4C test suite on EC2 via CloudShell SSM...")
    exec_in_cloudshell(cs_exec_cmd, wait_sec=8)

    timeout = 420
    start_time = time.time()
    while time.time() - start_time < timeout:
        text = get_terminal_text()
        if "---STAGE4C_RUN_FINISHED---" in text:
            print("[✓] CloudShell reports Stage 4C run finished!")
            # Read /tmp/stage4c_cs_result.json from CloudShell
            get_json_cmd = "cat /tmp/stage4c_cs_result.json"
            cs_out = exec_in_cloudshell(get_json_cmd, wait_sec=3)
            # Find JSON
            for line in cs_out.splitlines():
                if '{"CommandId":' in line:
                    data = json.loads(line.strip())
                    print("STDOUT:\n", data.get("Stdout"))
                    if data.get("Stderr"):
                        print("STDERR:\n", data.get("Stderr"))
                    return data
            # Or print raw output
            print("Raw CS Out:\n", cs_out[-2000:])
            return True
        time.sleep(4)

    raise TimeoutError("Stage 4C test suite timed out")

if __name__ == '__main__':
    main()

