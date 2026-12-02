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
  console.log('=== AREA 5: RECURRING COMMUTES & SCHEDULING ===');

  const driverEmail = 'stage5d.driver5@vitstudent.ac.in';
  const driverToken = sign({
    sub: '51111111-5555-5555-5555-511111111111',
    email: driverEmail,
    role: 'STUDENT',
    tokenVersion: 1,
    iss,
    aud: 'authenticated',
    user_metadata: { full_name: 'Stage 5D Driver 5' }
  });

  const dMe = await req('/api/users/me', 'GET', null, driverToken);

  const vehicleRes = await req('/api/vehicles', 'POST', {
    make: 'Maruti',
    model: 'Swift',
    color: 'Red',
    registrationNumber: 'TN01RECUR5D',
    capacity: 4
  }, driverToken);
  const vehicleId = vehicleRes.data?.id;

  const today = new Date();
  const startStr = today.toISOString().split('T')[0];
  const endD = new Date(today.getTime() + 14 * 86400000);
  const endStr = endD.toISOString().split('T')[0];

  // 5.1 Schedule validation: empty weekdays rejected
  const badRecurRes = await req('/api/recurring-commutes', 'POST', {
    vehicleId,
    origin: 'VIT Chennai',
    destination: 'Velachery',
    originLatitude: 12.8406,
    originLongitude: 80.1534,
    destinationLatitude: 12.9815,
    destinationLongitude: 80.2180,
    departureTime: '8:30', // invalid format (needs HH:mm)
    weekdays: [], // empty weekdays
    availableSeats: 3,
    costPerSeat: 70,
    startDate: startStr,
    endDate: endStr
  }, driverToken);
  record('5.1', 'Recurring Commute Schedule Validation', badRecurRes.status === 400, {
    status: badRecurRes.status,
    message: badRecurRes.data?.message
  });

  // 5.2 Valid recurring commute creation (Mon-Fri 08:30)
  const validRecurRes = await req('/api/recurring-commutes', 'POST', {
    vehicleId,
    origin: 'VIT Chennai',
    destination: 'Velachery MRTS',
    originLatitude: 12.8406,
    originLongitude: 80.1534,
    destinationLatitude: 12.9815,
    destinationLongitude: 80.2180,
    departureTime: '08:30',
    weekdays: [1, 2, 3, 4, 5],
    availableSeats: 3,
    costPerSeat: 70,
    startDate: startStr,
    endDate: endStr
  }, driverToken);
  const commuteId = validRecurRes.data?.id;
  record('5.2', 'Recurring Schedule Creation', validRecurRes.status === 201, {
    commuteId,
    status: validRecurRes.data?.status,
    rawStatus: validRecurRes.status
  });

  // 5.3 Automated rolling multi-day generation
  const generatedRides = await prisma.ride.count({ where: { recurringCommuteId: commuteId } });
  record('5.3', 'Rolling Multi-Day Ride Generation (14-Day Horizon)', generatedRides >= 5, {
    generatedRidesCount: generatedRides
  });

  // 5.4 Pause & Resume schedule
  const pauseRes = await req(`/api/recurring-commutes/${commuteId}/pause`, 'PATCH', {}, driverToken);
  const resumeRes = await req(`/api/recurring-commutes/${commuteId}/resume`, 'PATCH', {}, driverToken);
  record('5.4', 'Schedule Pause and Resume Lifecycle', (pauseRes.status === 200 || pauseRes.status === 204) && (resumeRes.status === 200 || resumeRes.status === 204), {
    pauseStatus: pauseRes.status,
    resumeStatus: resumeRes.status
  });

  // 5.5 Cancel schedule
  const cancelRecurRes = await req(`/api/recurring-commutes/${commuteId}/cancel`, 'PATCH', {}, driverToken);
  record('5.5', 'Schedule Cancellation', cancelRecurRes.status === 200 || cancelRecurRes.status === 204, {
    status: cancelRecurRes.status
  });

  // Teardown
  if (commuteId) {
    await prisma.ride.deleteMany({ where: { recurringCommuteId: commuteId } });
    await prisma.recurringCommute.deleteMany({ where: { id: commuteId } });
  }
  await prisma.vehicle.deleteMany({ where: { id: vehicleId } });
  await prisma.user.deleteMany({ where: { email: driverEmail } });

  console.log('AREA 5 COMPLETED SUCCESSFULLY');
}

run().catch(e => {
  console.error('AREA 5 ERROR:', e);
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
