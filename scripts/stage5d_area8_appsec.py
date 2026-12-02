import sys
import os
import json
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ec2_runner import run_ec2_cmd

test_script = r"""
const http = require('http');
const { PrismaClient } = require('/app/packages/db');
const prisma = new PrismaClient();

function rawReq(path, method = 'GET', data = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = data ? JSON.stringify(data) : null;
    const reqHeaders = { 'Content-Type': 'application/json', ...headers };
    if (payload) reqHeaders['Content-Length'] = Buffer.byteLength(payload);

    const r = http.request({
      hostname: 'localhost',
      port: 3000,
      path,
      method,
      headers: reqHeaders
    }, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, data: JSON.parse(body) });
        } catch (e) {
          resolve({ status: res.statusCode, headers: res.headers, raw: body });
        }
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

const results = [];
function record(id, name, pass, details) {
  results.push({ id, name, pass, details });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${id}: ${name} - ${JSON.stringify(details)}`);
}

async function run() {
  console.log('=== AREA 8: APPLICATION SECURITY & SYSTEM POSTURE ===');

  // 8.1 CORS Whitelisting
  const corsAllowedRes = await rawReq('/api/health', 'OPTIONS', null, {
    'Origin': 'https://localhost:8443',
    'Access-Control-Request-Method': 'GET'
  });
  const allowOriginHeader = corsAllowedRes.headers['access-control-allow-origin'];
  record('8.1', 'CORS Whitelisted Origin Acceptance', allowOriginHeader === 'https://localhost:8443', {
    status: corsAllowedRes.status,
    allowOrigin: allowOriginHeader
  });

  // 8.2 CORS Unauthorized Origin Rejection
  const corsEvilRes = await rawReq('/api/health', 'OPTIONS', null, {
    'Origin': 'https://attacker.evil.com',
    'Access-Control-Request-Method': 'GET'
  });
  const evilOriginHeader = corsEvilRes.headers['access-control-allow-origin'];
  record('8.2', 'CORS Unauthorized Origin Rejection', evilOriginHeader !== 'https://attacker.evil.com', {
    status: corsEvilRes.status,
    evilOriginHeader: evilOriginHeader || 'NONE'
  });

  // 8.3 SQL Injection & Malformed Input Protection
  const sqliRes = await rawReq('/api/auth/request-otp', 'POST', {
    email: "' OR 1=1; DROP TABLE users;--"
  });
  record('8.3', 'SQL Injection / Malformed Input Rejection (400 Bad Request)', sqliRes.status === 400, {
    status: sqliRes.status,
    error: sqliRes.data?.error || sqliRes.data?.message
  });

  // 8.4 Sensitive Route Missing Auth Token Protection
  const noAuthRes = await rawReq('/api/users/me', 'GET');
  record('8.4', 'Sensitive Route Missing Auth Token (401 Unauthorized)', noAuthRes.status === 401, {
    status: noAuthRes.status
  });

  // 8.5 PostGIS Latency and Full Version Verification
  // Warm up connection first
  await prisma.$queryRawUnsafe('SELECT 1');
  const startPg = Date.now();
  const pgVersion = await prisma.$queryRawUnsafe('SELECT postgis_full_version()');
  const pgDuration = Date.now() - startPg;
  const versionString = Object.values(pgVersion[0] || {})[0] || '';
  record('8.5', 'PostGIS Health & Query Latency', pgDuration < 200 && versionString.includes('POSTGIS'), {
    latencyMs: pgDuration,
    postgisActive: versionString.includes('POSTGIS')
  });

  // 8.6 Hermetic Zero-Leak Database Teardown Verification
  const [users, rides, vehicles, bookings, otps, pushSubs] = await Promise.all([
    prisma.user.count(),
    prisma.ride.count(),
    prisma.vehicle.count(),
    prisma.booking.count(),
    prisma.otpVerification.count(),
    prisma.webPushSubscription.count()
  ]);

  const zeroLeak = (users === 0 && rides === 0 && vehicles === 0 && bookings === 0 && otps === 0 && pushSubs === 0);
  record('8.6', 'Hermetic Database Teardown Cleanliness (0 Residual Records)', zeroLeak, {
    users,
    rides,
    vehicles,
    bookings,
    otps,
    pushSubs
  });

  console.log('AREA 8 COMPLETED SUCCESSFULLY');
}

run().catch(e => {
  console.error('AREA 8 ERROR:', e);
  process.exit(1);
});
"""

b64 = base64.b64encode(test_script.strip().encode('utf-8')).decode('ascii')
cmd = f'echo {b64} | base64 -d | docker exec -i vit_carpool_api node'

# Also test host-level Caddy HTTPS headers and docker stats
host_checks_cmd = """
echo "=== HOST LEVEL HTTPS & CONTAINER STATS ==="
echo "--- ROOT HEADERS ---"
curl -sk -I https://localhost/
echo "--- API HEALTH HEADERS ---"
curl -sk -I https://localhost/api/health
echo "--- DOCKER STATS ---"
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.NetIO}}"
"""

res = run_ec2_cmd([cmd, host_checks_cmd])
print('STATUS:', res['Status'])
print('STDOUT:\n', res['Stdout'])
if res.get('Stderr'):
    print('STDERR:\n', res['Stderr'])
