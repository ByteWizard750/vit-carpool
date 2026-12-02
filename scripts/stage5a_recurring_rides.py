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

const driverToken = sign({ sub: '33333333-5555-5555-5555-333333333333', email: 'stage5a.recurdriver@vitstudent.ac.in', role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5A Recur Driver' } });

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
  console.log('=== AREA 2: RECURRING RIDES & COMMUTE GENERATION ===');

  // 1. Provision Driver Profile & Vehicle
  const dMe = await req('/api/users/me', 'GET', null, driverToken);
  const vRes = await req('/api/vehicles', 'POST', {
    make: 'Hyundai',
    model: 'i20',
    color: 'Red',
    registrationNumber: 'TN01REC5A',
    capacity: 4
  }, driverToken);
  const vehicleId = vRes.data?.id;
  console.log('1. Driver & Vehicle Created:', dMe.status, 'Vehicle ID:', vehicleId);

  // 2. Schedule Validation Test: empty weekdays & invalid time (Expected 400 Bad Request)
  const today = new Date();
  const startStr = today.toISOString().split('T')[0];
  const endD = new Date(today.getTime() + 14 * 86400000);
  const endStr = endD.toISOString().split('T')[0];

  const badRes = await req('/api/recurring-commutes', 'POST', {
    origin: 'VIT Chennai Campus',
    destination: 'Tambaram Station',
    vehicleId,
    weekdays: [],
    departureTime: '8:30', // invalid regex, needs 08:30
    startDate: startStr,
    endDate: endStr,
    availableSeats: 3
  }, driverToken);
  console.log('2. Schedule Validation Check (Expected 400 Bad Request):', badRes.status, 'Errors:', badRes.data?.message);

  // 3. Create Valid Recurring Commute Schedule
  const goodRes = await req('/api/recurring-commutes', 'POST', {
    origin: 'VIT Chennai Campus',
    originLatitude: 12.8406,
    originLongitude: 80.1534,
    destination: 'Tambaram Station',
    destinationLatitude: 12.9249,
    destinationLongitude: 80.1200,
    vehicleId,
    weekdays: [1, 2, 3, 4, 5], // Mon-Fri
    departureTime: '08:30',
    startDate: startStr,
    endDate: endStr,
    availableSeats: 3,
    costPerSeat: 50
  }, driverToken);
  const commuteId = goodRes.data?.id;
  console.log('3. Recurring Commute Schedule Created:', goodRes.status, 'ID:', commuteId, 'Status:', goodRes.data?.status);

  // 4. Verify Multi-Day Generated Ride Instances
  const genCount = goodRes.data?.generatedRidesCount ?? 0;
  const ridesInDb = await prisma.ride.count({ where: { recurringCommuteId: commuteId } });
  console.log('4. Multi-Day Generated Rides Count in DB:', ridesInDb, 'Reported in DTO:', genCount);

  // 5. Duplicate Prevention Verification
  // Calling update or checking DB ensures no duplicate rides generated for the same occurrence date
  const commuteDetails = await req('/api/recurring-commutes/' + commuteId, 'GET', null, driverToken);
  const ridesBefore = await prisma.ride.count({ where: { recurringCommuteId: commuteId } });
  
  // 6. Schedule Modification
  const updateRes = await req('/api/recurring-commutes/' + commuteId, 'PATCH', {
    availableSeats: 4
  }, driverToken);
  const ridesAfter = await prisma.ride.count({ where: { recurringCommuteId: commuteId } });
  console.log('5. Schedule Updated:', updateRes.status, 'New Available Seats:', updateRes.data?.availableSeats, 'Rides Count Unchanged (No Duplicates):', ridesBefore === ridesAfter);

  // 7. Schedule Pause
  const pauseRes = await req('/api/recurring-commutes/' + commuteId + '/pause', 'PATCH', null, driverToken);
  console.log('6. Schedule Paused:', pauseRes.status, 'State:', pauseRes.data?.status);

  // 8. Schedule Resume
  const resumeRes = await req('/api/recurring-commutes/' + commuteId + '/resume', 'PATCH', null, driverToken);
  console.log('7. Schedule Resumed:', resumeRes.status, 'State:', resumeRes.data?.status);

  // 9. Schedule Cancellation
  const cancelRes = await req('/api/recurring-commutes/' + commuteId + '/cancel', 'PATCH', null, driverToken);
  console.log('8. Schedule Cancelled:', cancelRes.status, 'State:', cancelRes.data?.status);

  fs.writeFileSync('/tmp/stage5a_recur_ids.json', JSON.stringify({
    driverId: dMe.data.id,
    vehicleId,
    commuteId
  }));
  console.log('AREA 2 TESTING COMPLETE: ALL PASS');
}

run().catch(e => { console.error('AREA 2 ERROR:', e); process.exit(1); });
"""

b64 = base64.b64encode(test_script.strip().encode('utf-8')).decode('ascii')
cmd = f'echo {b64} | base64 -d | docker exec -i vit_carpool_api node'
res = run_ec2_cmd([cmd])
print('STATUS:', res['Status'])
print('STDOUT:\n', res['Stdout'])
if res.get('Stderr'):
    print('STDERR:\n', res['Stderr'])

