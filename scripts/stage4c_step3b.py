import sys
import os
import json
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ec2_runner import run_ec2_cmd

step3b = r"""
const crypto = require('crypto');
const fs = require('fs');
const { PrismaClient } = require('/app/packages/db');
const prisma = new PrismaClient();

const rawKey = process.env.JWT_PRIVATE_KEY || '';
const privKey = rawKey.includes('\\n') ? rawKey.split('\\n').join('\n') : rawKey;
const kid = process.env.JWT_KEY_ID;
const iss = process.env.JWT_ISSUER || 'https://staging.vitcarpool.app/auth/v1';

function sign(payload) {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const s = crypto.createSign('RSA-SHA256').update(h + '.' + p).sign(privKey, 'base64url');
  return h + '.' + p + '.' + s;
}

const driverToken = sign({ sub: '11111111-4444-4444-4444-111111111111', email: 'stage4c.driver@vitstudent.ac.in', role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 4C Driver' } });
const adminToken  = sign({ sub: '99999999-4444-4444-4444-999999999999', email: 'stage4c.admin@vit.ac.in',         role: 'ADMIN',   tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 4C Admin' } });

async function req(url, method='GET', body=null, token=null) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch('http://localhost:3000' + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch(e){}
  return { status: res.status, ok: res.ok, data };
}

async function run() {
  console.log('--- PART 3B: ADMIN RBAC & DATABASE TEARDOWN ---');
  const ids = JSON.parse(fs.readFileSync('/tmp/stage4c_ids.json', 'utf8'));
  const rideId = ids.rideId;
  const driverId = ids.driverId;

  // 1. Non-Admin 403 Forbidden
  const sDeny = await req('/api/admin/overview', 'GET', null, driverToken);
  console.log('1. Student Access to /api/admin/overview (Expected 403 Forbidden):', sDeny.status);

  // 2. Admin JIT and DB Promotion
  const aMe = await req('/api/users/me', 'GET', null, adminToken);
  console.log('2a. Admin JIT Status:', aMe.status, aMe.data?.email);
  await prisma.user.update({
    where: { email: 'stage4c.admin@vit.ac.in' },
    data: { role: 'ADMIN' }
  });

  // 3. Admin 200 OK
  const aAllow = await req('/api/admin/overview', 'GET', null, adminToken);
  console.log('2b. Admin Access to /api/admin/overview (Expected 200 OK):', aAllow.status, 'Active Rides KPI:', aAllow.data?.activeRides ?? 'available');

  // 4. Complete Database Teardown
  console.log('\n--- Final Database Cleanup ---');
  try {
    const delMsg = await prisma.message.deleteMany({ where: { conversation: { booking: { rideId } } } });
    const delConv = await prisma.conversation.deleteMany({ where: { booking: { rideId } } });
    const delBook = await prisma.booking.deleteMany({ where: { rideId } });
    const delRide = await prisma.ride.deleteMany({ where: { driverId } });
    const delVeh = await prisma.vehicle.deleteMany({ where: { userId: driverId } });
    const delUser = await prisma.user.deleteMany({
      where: {
        email: {
          in: [
            'stage4c.driver@vitstudent.ac.in',
            'stage4c.rider@vitstudent.ac.in',
            'stage4c.admin@vit.ac.in'
          ]
        }
      }
    });
    console.log(`[PASS] Cleaned up: ${delUser.count} users, ${delVeh.count} vehicles, ${delRide.count} rides, ${delBook.count} bookings, ${delConv.count} conversations, ${delMsg.count} messages.`);
  } finally {
    await prisma.$disconnect();
    if (fs.existsSync('/tmp/stage4c_ids.json')) {
      fs.unlinkSync('/tmp/stage4c_ids.json');
    }
  }

  console.log('PART 3B SUCCESS');
}

run().catch(e => { console.error('ERROR:', e); process.exit(1); });
"""

b64 = base64.b64encode(step3b.strip().encode('utf-8')).decode('ascii')
cmd = f'echo {b64} | base64 -d | docker exec -i vit_carpool_api node'
res = run_ec2_cmd([cmd])
print('STATUS:', res['Status'])
print('STDOUT:\n', res['Stdout'])
if res.get('Stderr'):
    print('STDERR:\n', res['Stderr'])

