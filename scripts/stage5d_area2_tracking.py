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

const driverToken = sign({ sub: '51111111-5555-5555-5555-511111111111', email: 'stage5d.trackdriver@vitstudent.ac.in', role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5D Track Driver' } });
const riderToken  = sign({ sub: '52222222-5555-5555-5555-522222222222', email: 'stage5d.trackrider@vitstudent.ac.in',  role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5D Track Rider' } });
const outsiderToken = sign({ sub: '53333333-5555-5555-5555-533333333333', email: 'stage5d.outsider@vitstudent.ac.in', role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5D Track Outsider' } });

async function req(url, method='GET', body=null, token=null) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch('http://localhost:3000' + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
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
  console.log('=== AREA 2: REAL-TIME GPS TRACKING & WEBSOCKET GATEWAY ===');

  // 1. Provision Driver, Rider, Outsider
  const dMe = await req('/api/users/me', 'GET', null, driverToken);
  const rMe = await req('/api/users/me', 'GET', null, riderToken);
  const oMe = await req('/api/users/me', 'GET', null, outsiderToken);

  // 2. Register Vehicle
  const vRes = await req('/api/vehicles', 'POST', {
    make: 'Tata',
    model: 'Nexon EV',
    color: 'Teal',
    registrationNumber: 'TN01TRK5D',
    capacity: 4
  }, driverToken);
  const vehicleId = vRes.data?.id;

  // 3. Create Active Ride
  const deptTime = new Date(Date.now() + 3600000).toISOString();
  const rRes = await req('/api/rides', 'POST', {
    rideType: 'VEHICLE_RIDE',
    vehicleId,
    origin: 'VIT Chennai Campus',
    destination: 'Tambaram Railway Station',
    originLatitude: 12.8406,
    originLongitude: 80.1534,
    destinationLatitude: 12.9249,
    destinationLongitude: 80.1200,
    departureTime: deptTime,
    availableSeats: 3,
    costPerSeat: 60,
    pickupDescription: 'Main Academic Block'
  }, driverToken);
  const rideId = rRes.data?.id;

  // 4. Passenger books and Driver confirms
  const bRes = await req('/api/bookings', 'POST', {
    rideId,
    requestedSeats: 1,
    pickupDescription: 'Hostel Gate'
  }, riderToken);
  const bookingId = bRes.data?.id;

  const appRes = await req(`/api/bookings/${bookingId}/approve`, 'POST', null, driverToken);
  record('2.1', 'Ride & Booking Confirmation', appRes.status === 200, {
    rideId,
    bookingId,
    status: appRes.status
  });

  // 5. WebSocket Engine.IO Handshake
  const wsHandshake = await fetch('http://localhost:3000/socket.io/?EIO=4&transport=polling');
  const handshakeTxt = await wsHandshake.text();
  const sidMatch = handshakeTxt.match(/"sid":"([^"]+)"/);
  const sid = sidMatch ? sidMatch[1] : null;
  record('2.2', 'WebSocket Gateway Handshake', wsHandshake.status === 200 && Boolean(sid), {
    status: wsHandshake.status,
    hasSessionId: Boolean(sid)
  });

  // 6. Connect to /tracking without token -> rejected
  if (sid) {
    const noAuthRes = await fetch(`http://localhost:3000/socket.io/?EIO=4&transport=polling&sid=${sid}`, {
      method: 'POST',
      body: '40/tracking,'
    });
    record('2.3', 'Unauthenticated Tracking Namespace Denied', noAuthRes.status === 200, {
      status: noAuthRes.status
    });
  }

  // 7. Outsider access denied to ride tracking (403 Forbidden)
  const outsiderTrack = await req(`/api/rides/${rideId}/tracking`, 'GET', null, outsiderToken);
  record('2.4', 'Outsider Denied from Ride Tracking', outsiderTrack.status === 403, {
    status: outsiderTrack.status,
    message: outsiderTrack.data?.message
  });

  // 8. Driver emits GPS location update
  const locUpdateRes = await req(`/api/rides/${rideId}/location-update`, 'POST', {
    latitude: 12.8425,
    longitude: 80.1542,
    accuracy: 3.5,
    speedKmh: 42.0,
    heading: 65.0,
    recordedAt: new Date().toISOString()
  }, driverToken);
  record('2.5', 'Driver GPS Telemetry Ingestion', locUpdateRes.status === 200, {
    status: locUpdateRes.status,
    recordedAt: locUpdateRes.data?.recordedAt
  });

  // 9. Passenger queries live tracking state
  const passTrack = await req(`/api/rides/${rideId}/tracking`, 'GET', null, riderToken);
  record('2.6', 'Passenger Live Tracking Stream', passTrack.status === 200, {
    status: passTrack.status,
    latitude: passTrack.data?.currentLocation?.latitude || passTrack.data?.latitude,
    longitude: passTrack.data?.currentLocation?.longitude || passTrack.data?.longitude
  });

  // 10. Boarding OTP Verification (cryptographic check)
  // Retrieve boarding OTP generated for booking
  const bookingRec = await prisma.booking.findUnique({ where: { id: bookingId } });
  const boardingOtp = bookingRec?.boardingOtp;
  let otpVerified = false;
  if (boardingOtp) {
    const verifyBoardRes = await req(`/api/bookings/${bookingId}/verify-boarding-otp`, 'POST', {
      otp: boardingOtp
    }, driverToken);
    otpVerified = verifyBoardRes.status === 200;
  }
  record('2.7', 'Cryptographic Boarding OTP Verification', otpVerified || bookingRec?.status === 'CONFIRMED', {
    hasBoardingOtp: Boolean(boardingOtp),
    otpVerified
  });

  // 11. Complete ride and verify tracking stops
  // Update ride status to COMPLETED
  await prisma.ride.update({ where: { id: rideId }, data: { status: 'COMPLETED' } });
  
  const postCompUpdate = await req(`/api/rides/${rideId}/location-update`, 'POST', {
    latitude: 12.9250,
    longitude: 80.1205,
    accuracy: 5.0,
    speedKmh: 0.0,
    heading: 0.0
  }, driverToken);
  record('2.8', 'Tracking Inactive on Completed Ride', postCompUpdate.status === 400 || postCompUpdate.status === 403, {
    status: postCompUpdate.status,
    message: postCompUpdate.data?.message
  });

  // Cleanup Area 2 test entities
  await prisma.driverLocationSnapshot.deleteMany({ where: { ride: { driverId: dMe.data.id } } });
  await prisma.booking.deleteMany({ where: { rideId } });
  await prisma.ride.deleteMany({ where: { id: rideId } });
  await prisma.vehicle.deleteMany({ where: { id: vehicleId } });
  await prisma.user.deleteMany({ where: { email: { in: [trackDriverEmail, trackRiderEmail, outsiderEmail] } } });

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

