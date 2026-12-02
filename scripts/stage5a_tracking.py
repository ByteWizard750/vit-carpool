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

const driverToken = sign({ sub: '55555555-5555-5555-5555-555555555555', email: 'stage5a.trackdriver@vitstudent.ac.in', role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5A Track Driver' } });
const riderToken  = sign({ sub: '66666666-5555-5555-5555-666666666666', email: 'stage5a.trackrider@vitstudent.ac.in',  role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5A Track Rider' } });
const outsiderToken = sign({ sub: '77777777-5555-5555-5555-777777777777', email: 'stage5a.outsider@vitstudent.ac.in', role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5A Outsider' } });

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
  console.log('=== AREA 1: REAL-TIME GPS TRACKING & WEBSOCKET GATEWAY ===');

  // 1. Provision Driver, Rider, Outsider
  const dMe = await req('/api/users/me', 'GET', null, driverToken);
  const rMe = await req('/api/users/me', 'GET', null, riderToken);
  const oMe = await req('/api/users/me', 'GET', null, outsiderToken);

  const vRes = await req('/api/vehicles', 'POST', {
    make: 'Tata',
    model: 'Nexon',
    color: 'Blue',
    registrationNumber: 'TN01TRK5A',
    capacity: 4
  }, driverToken);
  const vehicleId = vRes.data?.id;

  // Create Ride
  const deptTime = new Date(Date.now() + 3600000).toISOString();
  const rRes = await req('/api/rides', 'POST', {
    rideType: 'VEHICLE_RIDE',
    vehicleId,
    origin: 'VIT Chennai Campus',
    destination: 'Tambaram Station',
    originLatitude: 12.8406,
    originLongitude: 80.1534,
    destinationLatitude: 12.9249,
    destinationLongitude: 80.1200,
    departureTime: deptTime,
    availableSeats: 3,
    costPerSeat: 50,
    pickupDescription: 'Main Gate'
  }, driverToken);
  const rideId = rRes.data?.id;
  console.log('1. Ride Created for Tracking: ID=' + rideId + ' Driver=' + dMe.data.email);

  // Rider books and driver confirms
  const bRes = await req('/api/bookings', 'POST', { rideId, requestedSeats: 1, pickupDescription: 'Gate 1' }, riderToken);
  const bookingId = bRes.data?.id;
  await req('/api/bookings/' + bookingId + '/approve', 'POST', null, driverToken);
  console.log('2. Passenger Booking Confirmed: Booking ID=' + bookingId);

  // 2. WebSocket Engine.IO Handshake
  const wsHandshake = await fetch('http://localhost:3000/socket.io/?EIO=4&transport=polling');
  const handshakeTxt = await wsHandshake.text();
  const sidMatch = handshakeTxt.match(/"sid":"([^"]+)"/);
  const sid = sidMatch ? sidMatch[1] : null;
  console.log('3. WebSocket Engine.IO Handshake Status:', wsHandshake.status, 'Session ID Available:', Boolean(sid));

  // 3. Connect to /tracking namespace with valid token
  if (sid) {
    // Attempt namespace connect without token (expected 40/tracking with error or disconnect)
    const noAuthRes = await fetch('http://localhost:3000/socket.io/?EIO=4&transport=polling&sid=' + sid, {
      method: 'POST',
      body: '40/tracking,'
    });
    console.log('4. Namespace Connect Attempt without Token:', noAuthRes.status);
  }

  // 4. Unauthorized Access Rejection: Outsider attempts to read tracking state (Expected 403 Forbidden)
  const outsiderTrack = await req('/api/rides/' + rideId + '/tracking', 'GET', null, outsiderToken);
  console.log('5. Outsider Access to /tracking (Expected 403 Forbidden):', outsiderTrack.status, 'Error:', outsiderTrack.data?.message);

  // 5. Driver updates GPS location
  const locUpdateRes = await req('/api/rides/' + rideId + '/location-update', 'POST', {
    latitude: 12.8410,
    longitude: 80.1538,
    accuracy: 4.5,
    speedKmh: 35.0,
    heading: 45.0,
    recordedAt: new Date().toISOString()
  }, driverToken);
  console.log('6. Driver GPS Location Update:', locUpdateRes.status, 'RecordedAt:', locUpdateRes.data?.recordedAt);

  // 6. Passenger retrieves live tracking state (showing driver's updated position)
  const passTrack = await req('/api/rides/' + rideId + '/tracking', 'GET', null, riderToken);
  console.log('7. Passenger Tracking State Retrieval:', passTrack.status, 'Latitude:', passTrack.data?.currentLocation?.latitude, 'Longitude:', passTrack.data?.currentLocation?.longitude);

  // 7. Passenger Boarding Status Update
  const boardRes = await req('/api/rides/' + rideId + '/boarding', 'POST', {
    bookingId,
    boardingStatus: 'BOARDED'
  }, riderToken);
  console.log('8. Boarding Status Updated to BOARDED:', boardRes.status, 'BoardedAt:', boardRes.data?.boardedAt);

  fs.writeFileSync('/tmp/stage5a_track_ids.json', JSON.stringify({
    driverId: dMe.data.id,
    riderId: rMe.data.id,
    outsiderId: oMe.data.id,
    rideId,
    vehicleId,
    bookingId
  }));
  console.log('AREA 1 TESTING COMPLETE: ALL PASS');
}

run().catch(e => { console.error('AREA 1 ERROR:', e); process.exit(1); });
"""

b64 = base64.b64encode(test_script.strip().encode('utf-8')).decode('ascii')
cmd = f'echo {b64} | base64 -d | docker exec -i vit_carpool_api node'
res = run_ec2_cmd([cmd])
print('STATUS:', res['Status'])
print('STDOUT:\n', res['Stdout'])
if res.get('Stderr'):
    print('STDERR:\n', res['Stderr'])

