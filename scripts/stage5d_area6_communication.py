import sys
import os
import json
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ec2_runner import run_ec2_cmd

test_script = r"""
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

async function req(url, method='GET', body=null, token=null) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch('http://localhost:3000' + url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  let data = null;
  try { data = await res.json(); } catch(e){}
  return { status: res.status, ok: res.ok, data };
}

const results = [];
function record(id, name, pass, details) {
  results.push({ id, name, pass, details });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${id}: ${name} - ${JSON.stringify(details)}`);
}

async function run() {
  console.log('=== AREA 6: COMMUNICATION, SAFETY & MODERATION ===');

  const driverEmail   = 'stage5d.driver6@vitstudent.ac.in';
  const riderEmail    = 'stage5d.rider6@vitstudent.ac.in';
  const outsiderEmail = 'stage5d.outsider6@vitstudent.ac.in';

  const driverToken = sign({ sub: '61111111-6666-6666-6666-611111111111', email: driverEmail, role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5D Driver 6' } });
  const riderToken  = sign({ sub: '62222222-6666-6666-6666-622222222222', email: riderEmail,  role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5D Rider 6' } });
  const outsiderToken = sign({ sub: '63333333-6666-6666-6666-633333333333', email: outsiderEmail, role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5D Outsider 6' } });

  const dMe = await req('/api/users/me', 'GET', null, driverToken);
  const rMe = await req('/api/users/me', 'GET', null, riderToken);
  const oMe = await req('/api/users/me', 'GET', null, outsiderToken);

  const vehicleRes = await req('/api/vehicles', 'POST', {
    make: 'Toyota',
    model: 'Glanza',
    color: 'Blue',
    registrationNumber: 'TN01CHAT6D',
    capacity: 4
  }, driverToken);
  const vehicleId = vehicleRes.data?.id;

  const rideRes = await req('/api/rides', 'POST', {
    rideType: 'VEHICLE_RIDE',
    vehicleId,
    origin: 'VIT Chennai Campus',
    destination: 'Tambaram Station',
    originLatitude: 12.8406,
    originLongitude: 80.1534,
    destinationLatitude: 12.9249,
    destinationLongitude: 80.1000,
    departureTime: new Date(Date.now() + 86400000).toISOString(),
    availableSeats: 3,
    costPerSeat: 60,
    pickupDescription: 'Main Gate'
  }, driverToken);
  const rideId = rideRes.data?.id;

  const bookRes = await req('/api/bookings', 'POST', {
    rideId,
    requestedSeats: 1,
    pickupDescription: 'Main Gate'
  }, riderToken);
  const bookingId = bookRes.data?.id;

  await req(`/api/bookings/${bookingId}/approve`, 'POST', null, driverToken);

  // 6.1 Ride chat messaging between confirmed participants
  const convRes = await req(`/api/chat/conversations/booking/${bookingId}`, 'GET', null, riderToken);
  const convId = convRes.data?.id;

  let msgOk = false;
  if (convId) {
    const msgRes = await req(`/api/chat/conversations/${convId}/messages`, 'POST', {
      content: 'I will be at the gate in 5 minutes!'
    }, riderToken);
    msgOk = msgRes.status === 201;
  }
  record('6.1', 'In-App Ride Chat Message Dispatch', msgOk, {
    convId,
    msgOk
  });

  // 6.2 Outsider denied from conversation messages
  let outsiderDenied = false;
  if (convId) {
    const outsiderMsgRes = await req(`/api/chat/conversations/${convId}/messages`, 'POST', {
      content: 'I am an eavesdropper'
    }, outsiderToken);
    outsiderDenied = (outsiderMsgRes.status === 403);
    record('6.2', 'Outsider Eavesdropping Denial (403 Forbidden)', outsiderDenied, {
      status: outsiderMsgRes.status
    });
  }

  // 6.3 User Blocking
  const blockRes = await req(`/api/moderation/blocks/${rMe.data.id}`, 'POST', {
    reason: 'Unsafe passenger behavior'
  }, driverToken);
  record('6.3', 'User Mutual Blocking Initiation', blockRes.status === 201, {
    blockId: blockRes.data?.id
  });

  // 6.4 Mutual block verification
  const blockStatRes = await req(`/api/moderation/blocks/status/${rMe.data.id}`, 'GET', null, driverToken);
  const blockStatOk = blockStatRes.status === 200 && (blockStatRes.data?.isBlockedByMe === true || blockStatRes.data?.isBlockedMutual === true);
  record('6.4', 'Mutual Block Status Verification', blockStatOk, {
    isBlockedByMe: blockStatRes.data?.isBlockedByMe,
    isBlockedMutual: blockStatRes.data?.isBlockedMutual
  });

  // 6.5 Safety incident report submission
  const reportRes = await req('/api/moderation/reports', 'POST', {
    reportedUserId: rMe.data.id,
    rideId,
    category: 'INAPPROPRIATE_BEHAVIOR',
    description: 'Passenger was aggressive during pickup.'
  }, driverToken);
  const reportId = reportRes.data?.id;
  record('6.5', 'Safety Incident Reporting Dispatch', reportRes.status === 201, {
    reportId,
    status: reportRes.data?.status
  });

  // 6.6 Non-admin denied from admin reports queue (403 Forbidden)
  const nonAdminReports = await req('/api/admin/reports', 'GET', null, driverToken);
  record('6.6', 'Non-Admin Denied Access to Incident Queue', nonAdminReports.status === 403, {
    status: nonAdminReports.status
  });

  // Teardown
  await prisma.report.deleteMany({ where: { rideId } });
  await prisma.message.deleteMany({ where: { senderId: { in: [rMe.data.id, dMe.data.id, oMe.data.id] } } });
  await prisma.conversation.deleteMany({ where: { id: convId } });
  await prisma.block.deleteMany({ where: { blockerId: dMe.data.id } });
  await prisma.booking.deleteMany({ where: { rideId } });
  await prisma.ride.deleteMany({ where: { id: rideId } });
  await prisma.vehicle.deleteMany({ where: { id: vehicleId } });
  await prisma.user.deleteMany({ where: { email: { in: [driverEmail, riderEmail, outsiderEmail] } } });

  console.log('AREA 6 COMPLETED SUCCESSFULLY');
}

run().catch(e => {
  console.error('AREA 6 ERROR:', e);
  process.exit(1);
});
"""

b64 = base64.b64encode(test_script.strip().encode('utf-8')).decode('ascii')
cmd = f'echo {b64} | base64 -d | docker exec -i vit_carpool_api node'
res = run_ec2_cmd([cmd])
print('STATUS:', res['Status'])
print('STDOUT:\n', res['Stdout'])
if res.get('Stderr'):
    print('STDERR:\n', res['Stderr'])
