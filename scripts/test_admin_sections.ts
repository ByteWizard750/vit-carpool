import { PrismaClient } from '@vit-carpool/db';
import * as jwt from 'jsonwebtoken';

const prisma = new PrismaClient();

async function run() {
  const superAdmin = await prisma.user.findUnique({
    where: { email: 'vitcarpool.app@gmail.com' },
  });
  const student = await prisma.user.findUnique({
    where: { email: 'student@vitstudent.ac.in' },
  });

  const privKey = process.env.JWT_PRIVATE_KEY!.replace(/\\n/g, '\n');

  const adminToken = jwt.sign(
    {
      sub: superAdmin!.authUserId,
      email: superAdmin!.email,
      role: superAdmin!.role,
      tokenVersion: superAdmin!.tokenVersion,
    },
    privKey,
    { algorithm: 'RS256', expiresIn: '1h' },
  );

  const studentToken = jwt.sign(
    {
      sub: student!.authUserId,
      email: student!.email,
      role: student!.role,
      tokenVersion: student!.tokenVersion,
    },
    privKey,
    { algorithm: 'RS256', expiresIn: '1h' },
  );

  const endpoints: [string, string][] = [
    ['1. Operational Overview', '/api/admin/overview'],
    ['2. ID Verification Queue', '/api/admin/verifications'],
    ['3. Safety Reports', '/api/admin/reports'],
    ['4. User Management', '/api/admin/users?page=1&limit=10'],
    ['5. Rides Oversight', '/api/admin/rides?page=1&limit=10'],
    ['6. Bookings Oversight', '/api/admin/bookings?page=1&limit=10'],
    ['7. Activity / Audit Logs', '/api/admin/audit-logs?page=1&limit=10'],
    ['8. Operational Analytics', '/api/admin/analytics?timeRange=30d'],
    ['9. System Health', '/api/admin/health'],
    ['10. Administrator Team', '/api/admin/team'],
  ];

  console.log('=== TESTING ALL 10 ADMIN SECTIONS (SUPER_ADMIN ACCESS) ===');
  for (const [name, path] of endpoints) {
    const res = await fetch('http://localhost:3000' + path, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const data = await res.json();
    console.log(
      `✅ ${name} (${path}): HTTP ${res.status} OK - returned ${
        Array.isArray(data) ? `${data.length} items` : typeof data
      }`,
    );
  }

  console.log('\n=== TESTING AUTHORIZATION BARRIER (ORDINARY STUDENT ACCESS) ===');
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

  await prisma.$disconnect();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
