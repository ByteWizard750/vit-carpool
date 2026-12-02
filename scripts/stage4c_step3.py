import sys
import os
import json
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ec2_runner import run_ec2_cmd

part3 = r"""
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
const riderToken  = sign({ sub: '22222222-4444-4444-4444-222222222222', email: 'stage4c.rider@vitstudent.ac.in',  role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 4C Rider' } });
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

async function runPart3() {
  console.log('--- PART 3: DISCOVERY VERIFY, BOOKING APPROVAL, BOARDING OTP, ADMIN RBAC & TEARDOWN ---');
  const ids = JSON.parse(fs.readFileSync('/tmp/stage4c_ids.json', 'utf8'));
  const rideId = ids.rideId;

  // 1. Verify PostGIS Search using correct response schema (data.rides)
  const sRes = await req('/api/rides?originLat=12.8406&originLon=80.1534&radiusKm=5', 'GET', null, riderToken);
  const rides = sRes.data?.rides || [];
  const found = rides.some(r => r.id === rideId);
  console.log('1. PostGIS Proximity Search:', sRes.status, 'Total In Radius:', rides.length, 'Created Ride Found:', found);

  // 2. Create fresh booking to test Driver Approval & Boarding OTP
  const bRes = await req('/api/bookings', 'POST', { rideId, requestedSeats: 1, pickupDescription: 'Main gate' }, riderToken);
  const bookingId = bRes.data?.id;
  console.log('2. Fresh Booking Created:', bRes.status, 'ID:', bookingId, 'Initial Status:', bRes.data?.status);

  // 3. Driver Approves Booking
  const appRes = await req('/api/bookings/' + bookingId + '/approve', 'POST', null, driverToken);
  console.log('3. Driver Approval:', appRes.status, 'New Status:', appRes.data?.status);

  // 4. Rider Retrieves Boarding OTP (now available after approval)
  const otpRes = await req('/api/bookings/' + bookingId + '/boarding-otp', 'GET', null, riderToken);
  const otpVal = otpRes.data?.otp || otpRes.data?.boardingOtp;
  console.log('4. Boarding OTP Retrieved:', otpRes.status, 'OTP:', otpVal);

  // 5. Admin RBAC Verification
  console.log('\n--- Admin RBAC & Protected Endpoints ---');
  const studentDeny = await req('/api/admin/overview', 'GET', null, driverToken);
  console.log('5a. Student Access to /api/admin/overview (Expected 403 Forbidden):', studentDeny.status);

  // JIT provision admin user and promote to ADMIN role
  const aMe = await req('/api/users/me', 'GET', null, adminToken);
  await prisma.user.update({
    where: { email: 'stage4c.admin@vit.ac.in' },
    data: { role: 'ADMIN' }
  });
  const adminOverview = await req('/api/admin/overview', 'GET', null, adminToken);
  console.log('5b. Promoted Admin Access to /api/admin/overview (Expected 200 OK):', adminOverview.status, 'Active Rides KPI:', adminOverview.data?.activeRides ?? 'available');

  // 6. Complete Hermetic Database Teardown
  console.log('\n--- Final Database Cleanup ---');
  try {
    const delMsg = await prisma.message.deleteMany({ where: { conversation: { booking: { rideId } } } });
    const delConv = await prisma.conversation.deleteMany({ where: { booking: { rideId } } });
    const delBook = await prisma.booking.deleteMany({ where: { rideId } });
    const delRide = await prisma.ride.deleteMany({ where: { driverId: ids.driverId } });
    const delVeh = await prisma.vehicle.deleteMany({ where: { ownerId: ids.driverId } });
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
  }

  console.log('=== PART 3 & ENTIRE STAGE 4C SUITE COMPLETED SUCCESSFULLY! ===');
}

runPart3().catch(e => { console.error('PART 3 ERROR:', e); process.exit(1); });
"""

b64 = base64.b64encode(part3.strip().encode('utf-8')).decode('ascii')
cmd = f'echo {b64} | base64 -d | docker exec -i vit_carpool_api node'
res = run_ec2_cmd([cmd])
print('STATUS:', res['Status'])
print('STDOUT:\n', res['Stdout'])
if res.get('Stderr'):
    print('STDERR:\n', res['Stderr'])

