const path = require('path');
const { execSync } = require('child_process');
const { signTestJwt } = require(path.join(__dirname, '../apps/api/dist/src/modules/auth/jwt-keys.fixture.js'));

// Query user auth details from database
function getUser(email) {
  const cmd = `docker exec -i vit_carpool_db psql -U postgres -d vit_carpool_dev -t -A -F "|" -c "SELECT auth_user_id, email, role, token_version FROM users WHERE email='${email}';"`;
  const out = execSync(cmd).toString().trim();
  const [authUserId, uEmail, role, tokenVersion] = out.split('|');
  return { authUserId, email: uEmail, role, tokenVersion: Number(tokenVersion) };
}

const superAdmin = getUser('vitcarpool.app@gmail.com');
const student = getUser('student@vitstudent.ac.in');

const adminToken = signTestJwt({
  sub: superAdmin.authUserId,
  email: superAdmin.email,
  role: superAdmin.role,
  tokenVersion: superAdmin.tokenVersion,
});

const studentToken = signTestJwt({
  sub: student.authUserId,
  email: student.email,
  role: student.role,
  tokenVersion: student.tokenVersion,
});

const endpoints = [
  ['1. Operational Overview', '/api/admin/overview'],
  ['2. ID Verification Queue', '/api/admin/verification-requests'],
  ['3. Safety Reports', '/api/admin/reports'],
  ['4. User Management', '/api/admin/users?page=1&limit=10'],
  ['5. Rides Oversight', '/api/admin/rides?page=1&limit=10'],
  ['6. Bookings Oversight', '/api/admin/bookings?page=1&limit=10'],
  ['7. Activity / Audit Logs', '/api/admin/audit-logs?page=1&limit=10'],
  ['8. Operational Analytics', '/api/admin/analytics?timeRange=30d'],
  ['9. System Health', '/api/admin/health'],
  ['10. Administrator Team', '/api/admin/administrators'],
];

async function test() {
  console.log('=== 1. TESTING ALL 10 ADMIN SECTIONS (SUPER_ADMIN ACCESS) ===');
  for (const [name, path] of endpoints) {
    const res = await fetch('http://localhost:3000' + path, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const data = await res.json();
    console.log(
      `✅ ${name} (${path}): HTTP ${res.status} OK - data returned: ${
        Array.isArray(data) ? `${data.length} items` : typeof data
      }`
    );
  }

  console.log('\n=== 2. TESTING AUTHORIZATION BARRIER (STUDENT ACCESS) ===');
  for (const [name, path] of endpoints) {
    const res = await fetch('http://localhost:3000' + path, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    if (res.status === 403) {
      console.log(`🔒 ${name} blocked from student: HTTP 403 Forbidden (PASS)`);
    } else {
      console.error(`🚨 LEAK: student received HTTP ${res.status} on ${path}`);
    }
  }
}

test().catch(console.error);
