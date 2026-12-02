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
  console.log('=== AREA 4: RIDE LIFECYCLE & CONCURRENCY INVARIANTS ===');

  const driverEmail = 'stage5d.driver4@vitstudent.ac.in';
  const riderEmail  = 'stage5d.rider4@vitstudent.ac.in';
  const outsiderEmail = 'stage5d.outsider4@vitstudent.ac.in';

  const driverToken = sign({ sub: '41111111-4444-4444-4444-411111111111', email: driverEmail, role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5D Driver 4' } });
  const riderToken  = sign({ sub: '42222222-4444-4444-4444-422222222222', email: riderEmail,  role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5D Rider 4' } });
  const outsiderToken = sign({ sub: '43333333-4444-4444-4444-433333333333', email: outsiderEmail, role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5D Outsider 4' } });

  const dMe = await req('/api/users/me', 'GET', null, driverToken);
  const rMe = await req('/api/users/me', 'GET', null, riderToken);
  const oMe = await req('/api/users/me', 'GET', null, outsiderToken);

  const vehicleRes = await req('/api/vehicles', 'POST', {
    make: 'Hyundai',
    model: 'i20',
    color: 'White',
    registrationNumber: 'TN01LIFE5D',
    capacity: 4
  }, driverToken);
  const vehicleId = vehicleRes.data?.id;

  // 4.1 Capacity limit invariant: offering 4 passenger seats in 4-seat car rejected (driver seat required)
  const badCapacityRide = await req('/api/rides', 'POST', {
    rideType: 'VEHICLE_RIDE',
    vehicleId,
    origin: 'VIT Chennai',
    destination: 'Chennai Airport',
    originLatitude: 12.8406,
    originLongitude: 80.1534,
    destinationLatitude: 12.9941,
    destinationLongitude: 80.1709,
    departureTime: new Date(Date.now() + 86400000).toISOString(),
    availableSeats: 4,
    costPerSeat: 150
  }, driverToken);
  record('4.1', 'Vehicle Capacity Invariant (Driver Seat Reservation)', badCapacityRide.status === 400, {
    status: badCapacityRide.status,
    message: badCapacityRide.data?.message
  });

  // 4.2 Valid ride creation
  const validRideRes = await req('/api/rides', 'POST', {
    rideType: 'VEHICLE_RIDE',
    vehicleId,
    origin: 'VIT Chennai Campus',
    destination: 'Chennai Airport',
    originLatitude: 12.8406,
    originLongitude: 80.1534,
    destinationLatitude: 12.9941,
    destinationLongitude: 80.1709,
    departureTime: new Date(Date.now() + 86400000).toISOString(),
    availableSeats: 3,
    costPerSeat: 150,
    pickupDescription: 'Hostel Gate 2'
  }, driverToken);
  const rideId = validRideRes.data?.id;
  record('4.2', 'Valid Ride Creation', validRideRes.status === 201, {
    rideId,
    availableSeats: validRideRes.data?.availableSeats
  });

  // 4.3 Ride discovery search
  const searchRes = await req(`/api/rides?originLat=12.8406&originLon=80.1534&destLat=12.9941&destLon=80.1709&radiusKm=5`, 'GET', null, riderToken);
  const foundRide = searchRes.data?.rides ? searchRes.data.rides.some(r => r.id === rideId) : (searchRes.data?.length > 0);
  record('4.3', 'PostGIS Ride Discovery Search', searchRes.status === 200, {
    status: searchRes.status,
    found: foundRide,
    count: searchRes.data?.rides?.length || 0
  });

  // 4.4 Passenger booking request
  const lifeBookRes = await req('/api/bookings', 'POST', {
    rideId,
    requestedSeats: 1,
    pickupDescription: 'Block D'
  }, riderToken);
  const bookingId = lifeBookRes.data?.id;
  record('4.4', 'Passenger Booking Creation', lifeBookRes.status === 201, {
    bookingId,
    status: lifeBookRes.data?.status
  });

  // 4.5 Driver approval & seat decrement
  const approveRes = await req(`/api/bookings/${bookingId}/approve`, 'POST', null, driverToken);
  const updatedRide = await prisma.ride.findUnique({ where: { id: rideId } });
  record('4.5', 'Driver Approval & Seat Decrement Enforcement', (approveRes.status === 200 || approveRes.status === 201) && updatedRide?.availableSeats === 2, {
    status: approveRes.status,
    availableSeatsRemaining: updatedRide?.availableSeats
  });

  // 4.6 Duplicate booking prevention
  const dupBookRes = await req('/api/bookings', 'POST', {
    rideId,
    requestedSeats: 1,
    pickupDescription: 'Block D again'
  }, riderToken);
  record('4.6', 'Duplicate Booking Prevention', dupBookRes.status === 400 || dupBookRes.status === 409, {
    status: dupBookRes.status,
    message: dupBookRes.data?.message
  });

  // 4.7 Over-capacity booking rejection
  const overCapRes = await req('/api/bookings', 'POST', {
    rideId,
    requestedSeats: 10,
    pickupDescription: 'Busload'
  }, outsiderToken);
  record('4.7', 'Over-Capacity Booking Rejection', overCapRes.status === 400, {
    status: overCapRes.status,
    message: overCapRes.data?.message
  });

  // 4.8 Direct boarding transition rejected without OTP
  const directBoardRes = await req(`/api/rides/${rideId}/boarding`, 'POST', {
    bookingId,
    boardingStatus: 'BOARDED'
  }, riderToken);
  record('4.8', 'Direct Boarding Transition Rejection Without OTP', directBoardRes.status === 400 || directBoardRes.status === 403, {
    status: directBoardRes.status,
    message: directBoardRes.data?.message
  });

  // 4.9 Cryptographic Boarding OTP Verification
  const otpFetchRes = await req(`/api/bookings/${bookingId}/boarding-otp`, 'GET', null, riderToken);
  const rawOtp = (otpFetchRes.data?.rawOtp || otpFetchRes.data?.otp || '').replace(/\s+/g, '');
  let lifeOtpOk = false;
  let otpVerifyRes = null;
  if (rawOtp) {
    otpVerifyRes = await req(`/api/bookings/${bookingId}/verify-boarding`, 'POST', {
      otp: rawOtp
    }, driverToken);
    lifeOtpOk = otpVerifyRes.status === 200;
  }
  record('4.9', 'Boarding OTP Verification & Transition', lifeOtpOk, {
    hasOtp: Boolean(rawOtp),
    lifeOtpOk,
    otpVerifyStatus: otpVerifyRes?.status,
    otpVerifyData: otpVerifyRes?.data
  });

  // Cleanup
  await prisma.booking.deleteMany({ where: { rideId } });
  await prisma.ride.deleteMany({ where: { id: rideId } });
  await prisma.vehicle.deleteMany({ where: { id: vehicleId } });
  await prisma.user.deleteMany({ where: { email: { in: [driverEmail, riderEmail, outsiderEmail] } } });

  console.log('AREA 4 COMPLETED SUCCESSFULLY');
}

run().catch(e => {
  console.error('AREA 4 ERROR:', e);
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
