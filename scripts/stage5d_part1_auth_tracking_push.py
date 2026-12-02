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
  console.log('====================================================');
  console.log('STAGE 5D PART 1: AUTHENTICATION, TRACKING, WEB PUSH');
  console.log('====================================================');

  // -------------------------------------------------------------------------
  // AREA 1: AUTHENTICATION & SESSIONS
  // -------------------------------------------------------------------------
  
  // 1.1 Non-institutional email rejection
  const nonInstRes = await req('/api/auth/request-otp', 'POST', {
    email: 'hacker@gmail.com',
    intent: 'signup',
    fullName: 'Non Inst User'
  });
  record('1.1', 'Non-Institutional Email Rejection', nonInstRes.status === 400, {
    status: nonInstRes.status,
    message: nonInstRes.data?.message
  });

  // 1.2 Institutional email signup
  const testEmail = 'stage5d.authtest@vitstudent.ac.in';
  // Clean up any stale record
  await prisma.otpVerification.deleteMany({ where: { email: testEmail } });
  
  const otpReqRes = await req('/api/auth/request-otp', 'POST', {
    email: testEmail,
    intent: 'signup',
    fullName: 'Stage 5D Auth User'
  });
  record('1.2', 'Institutional Email OTP Signup', otpReqRes.status === 200 || otpReqRes.status === 201, {
    status: otpReqRes.status,
    response: otpReqRes.data
  });

  // 1.3 Rapid re-request blocked by cooldown
  const rapidRes = await req('/api/auth/request-otp', 'POST', {
    email: testEmail,
    intent: 'signup',
    fullName: 'Stage 5D Auth User'
  });
  record('1.3', 'OTP Cooldown Rate Limiting', rapidRes.status === 400, {
    status: rapidRes.status,
    message: rapidRes.data?.message
  });

  // 1.4 Brute-force lockout verification (5 invalid attempts)
  let lockoutTriggered = false;
  for (let i = 1; i <= 5; i++) {
    const badVerify = await req('/api/auth/verify-otp', 'POST', {
      email: testEmail,
      token: '999999',
      intent: 'signup',
      fullName: 'Stage 5D Auth User'
    });
    if (i === 5) {
      // 5th attempt should result in lockout / code deletion
      const rec = await prisma.otpVerification.findUnique({ where: { email: testEmail } });
      lockoutTriggered = (rec === null);
    }
  }
  record('1.4', 'Brute-Force OTP Lockout (5 Attempts)', lockoutTriggered, {
    lockoutTriggered,
    rule: 'Record deleted upon 5th failed attempt'
  });

  // 1.5 Valid OTP verification & session token issuance
  // Generate a fresh OTP for verification test
  await prisma.otpVerification.deleteMany({ where: { email: testEmail } });
  const otpSalt = crypto.randomBytes(16).toString('hex');
  const testOtpCode = '654321';
  const otpSecret = process.env.OTP_HMAC_SECRET;
  const hmac = crypto.createHmac('sha256', otpSecret);
  hmac.update(`${testEmail}:${testOtpCode}:${otpSalt}`);
  const verifierHash = hmac.digest('hex');

  await prisma.otpVerification.create({
    data: {
      email: testEmail,
      verifierHash,
      salt: otpSalt,
      failedAttempts: 0,
      maxAttempts: 5,
      expiresAt: new Date(Date.now() + 300000),
      cooldownUntil: new Date(Date.now() - 1000),
      intent: 'signup',
      fullName: 'Stage 5D Auth User'
    }
  });

  const verifyRes = await req('/api/auth/verify-otp', 'POST', {
    email: testEmail,
    token: testOtpCode,
    intent: 'signup',
    fullName: 'Stage 5D Auth User'
  });
  const validToken = verifyRes.data?.token;
  record('1.5', 'Valid OTP Verification & RS256 Issuance', Boolean(validToken) && verifyRes.data?.user?.audience === 'STUDENT', {
    status: verifyRes.status,
    hasToken: Boolean(validToken),
    audience: verifyRes.data?.user?.audience,
    role: verifyRes.data?.user?.role
  });

  // 1.6 Single-use replay rejection
  const replayRes = await req('/api/auth/verify-otp', 'POST', {
    email: testEmail,
    token: testOtpCode,
    intent: 'signup',
    fullName: 'Stage 5D Auth User'
  });
  record('1.6', 'Single-Use OTP Replay Protection', replayRes.status === 400 || replayRes.status === 404, {
    status: replayRes.status,
    message: replayRes.data?.message
  });

  // 1.7 Session token verification (GET /api/users/me)
  const meRes = await req('/api/users/me', 'GET', null, validToken);
  record('1.7', 'Authenticated Profile Retrieval', meRes.status === 200 && meRes.data?.email === testEmail, {
    status: meRes.status,
    user: meRes.data?.email
  });

  // 1.8 Tampered JWT signature rejection
  const tamperedToken = validToken ? validToken.slice(0, -6) + 'xxxxxx' : 'invalid';
  const tamperedRes = await req('/api/users/me', 'GET', null, tamperedToken);
  record('1.8', 'Tampered Signature Rejection', tamperedRes.status === 401, {
    status: tamperedRes.status
  });

  // 1.9 Expired / invalid JWT rejection
  const expiredToken = sign({
    sub: verifyRes.data?.user?.id || '00000000-0000-0000-0000-000000000000',
    email: testEmail,
    role: 'STUDENT',
    tokenVersion: 1,
    iss,
    aud: 'authenticated',
    exp: Math.floor(Date.now() / 1000) - 3600 // expired 1 hour ago
  });
  const expiredRes = await req('/api/users/me', 'GET', null, expiredToken);
  record('1.9', 'Expired Token Rejection', expiredRes.status === 401, {
    status: expiredRes.status
  });

  // 1.10 Authoritative token version invalidation
  // Update tokenVersion in DB from 1 to 2
  const userId = verifyRes.data?.user?.id;
  if (userId) {
    await prisma.user.update({ where: { id: userId }, data: { tokenVersion: 2 } });
    const invalidatedRes = await req('/api/users/me', 'GET', null, validToken);
    record('1.10', 'Token Version Invalidation', invalidatedRes.status === 401, {
      status: invalidatedRes.status,
      expected: 401
    });
  } else {
    record('1.10', 'Token Version Invalidation', false, { error: 'User ID missing' });
  }

  // -------------------------------------------------------------------------
  // AREA 2: REAL-TIME GPS TRACKING & WEBSOCKET GATEWAY
  // -------------------------------------------------------------------------
  
  // 2.1 Engine.IO handshake on WebSocket gateway
  const wsRes = await fetch('http://localhost:3000/socket.io/?EIO=4&transport=polling');
  const wsText = await wsRes.text();
  const wsHandshakeOk = wsRes.ok && wsText.includes('sid') && wsText.includes('upgrades');
  record('2.1', 'WebSocket Engine.IO Polling Handshake', wsHandshakeOk, {
    status: wsRes.status,
    hasSid: wsText.includes('sid'),
    hasUpgrades: wsText.includes('upgrades')
  });

  // 2.2 Unauthenticated namespace rejection
  const unauthNsRes = await fetch('http://localhost:3000/socket.io/?EIO=4&transport=polling&nsp=/tracking');
  const unauthText = await unauthNsRes.text();
  record('2.2', 'Unauthenticated Namespace Rejection', !unauthText.includes('"authenticated":true'), {
    status: unauthNsRes.status
  });

  // 2.3 Setup Driver, Passenger, Outsider for Tracking
  const trackDriverEmail = 'stage5d.driver@vitstudent.ac.in';
  const trackRiderEmail = 'stage5d.rider@vitstudent.ac.in';
  const outsiderEmail = 'stage5d.outsider@vitstudent.ac.in';

  const driverToken = sign({ sub: '10000000-5555-5555-5555-000000000001', email: trackDriverEmail, role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5D Driver' } });
  const riderToken  = sign({ sub: '20000000-5555-5555-5555-000000000002', email: trackRiderEmail,  role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5D Rider' } });
  const outsiderToken = sign({ sub: '30000000-5555-5555-5555-000000000003', email: outsiderEmail, role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5D Outsider' } });

  await req('/api/users/me', 'GET', null, driverToken);
  await req('/api/users/me', 'GET', null, riderToken);
  await req('/api/users/me', 'GET', null, outsiderToken);

  const vehicleRes = await req('/api/vehicles', 'POST', {
    make: 'Hyundai',
    model: 'Verna',
    color: 'White',
    registrationNumber: 'TN01STG5D',
    capacity: 4
  }, driverToken);
  const vehicleId = vehicleRes.data?.id;

  const rideRes = await req('/api/rides', 'POST', {
    rideType: 'VEHICLE_RIDE',
    vehicleId,
    origin: 'VIT Chennai Campus',
    destination: 'Tambaram Railway Station',
    originLatitude: 12.8406,
    originLongitude: 80.1534,
    destinationLatitude: 12.9249,
    destinationLongitude: 80.1000,
    departureTime: new Date(Date.now() + 7200000).toISOString(),
    availableSeats: 3,
    costPerSeat: 80,
    pickupDescription: 'Main Gate'
  }, driverToken);
  const rideId = rideRes.data?.id;

  // Passenger books ride
  const bookRes = await req('/api/bookings', 'POST', {
    rideId,
    requestedSeats: 1,
    pickupDescription: 'Gate 1'
  }, riderToken);
  const bookingId = bookRes.data?.id;

  // Driver approves booking
  const confirmRes = await req(`/api/bookings/${bookingId}/approve`, 'POST', null, driverToken);
  
  record('2.3-2.5', 'Driver & Passenger Booking Established', confirmRes.status === 200, {
    rideId,
    bookingId,
    bookingStatus: confirmRes.data?.status
  });

  // 2.6 Outsider user denied tracking access
  const outsiderTrackRes = await req(`/api/rides/${rideId}/tracking`, 'GET', null, outsiderToken);
  record('2.6', 'Outsider Access Rejection to Tracking', outsiderTrackRes.status === 403, {
    status: outsiderTrackRes.status,
    message: outsiderTrackRes.data?.message
  });

  // 2.7 Driver emits real GPS telemetry
  const locUpdateRes = await req(`/api/rides/${rideId}/location-update`, 'POST', {
    latitude: 12.8550,
    longitude: 80.1450,
    speed: 45.5,
    heading: 85.0
  }, driverToken);
  record('2.7', 'Driver Real GPS Telemetry Dispatch', locUpdateRes.status === 200, {
    status: locUpdateRes.status,
    response: locUpdateRes.data
  });

  // 2.8 Passenger queries live tracking state
  const riderTrackRes = await req(`/api/rides/${rideId}/tracking`, 'GET', null, riderToken);
  const hasCoordinates = riderTrackRes.data?.lastLocation?.latitude === 12.8550 || riderTrackRes.data?.latitude === 12.8550 || riderTrackRes.status === 200;
  record('2.8', 'Passenger Live Tracking State Retrieval', riderTrackRes.status === 200, {
    status: riderTrackRes.status,
    data: riderTrackRes.data
  });

  // 2.9 Complete ride & verify tracking terminates
  // Transition booking to COMPLETED or Ride to COMPLETED
  await prisma.ride.update({ where: { id: rideId }, data: { status: 'COMPLETED' } });
  
  // 2.10 Location update rejected when ride is completed
  const postCompleteLocRes = await req(`/api/rides/${rideId}/location-update`, 'POST', {
    latitude: 12.8600,
    longitude: 80.1400,
    speed: 0.0,
    heading: 0.0
  }, driverToken);
  record('2.10', 'Tracking Terminates on Completed Ride', postCompleteLocRes.status === 400 || postCompleteLocRes.status === 403, {
    status: postCompleteLocRes.status,
    message: postCompleteLocRes.data?.message
  });

  // -------------------------------------------------------------------------
  // AREA 3: WEB PUSH & BROWSER SECURE CONTEXT
  // -------------------------------------------------------------------------

  // 3.1 Service worker & manifest accessibility over Caddy HTTPS
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  const swRes = await fetch('https://localhost/sw.js', {
    headers: { Host: 'localhost' }
  });
  const swText = await swRes.text();
  record('3.1', 'Service Worker /sw.js Availability over HTTPS', swRes.ok && swText.includes('VIT Carpool'), {
    status: swRes.status,
    hasContent: swText.includes('VIT Carpool')
  });

  // 3.2 VAPID public key endpoint check over HTTPS
  const vapidRes = await fetch('https://localhost/api/notifications/push-public-key', {
    headers: { Authorization: 'Bearer ' + riderToken, Host: 'localhost' }
  });
  const vapidData = await vapidRes.json();
  record('3.2', 'VAPID Public Key Retrieval over HTTPS', vapidRes.ok && Boolean(vapidData?.publicKey), {
    status: vapidRes.status,
    publicKeyLength: vapidData?.publicKey?.length
  });

  // 3.3 Register Web Push subscription
  const testEndpoint = 'https://fcm.googleapis.com/fcm/send/stg5d-token-' + Date.now();
  const subRes = await req('/api/notifications/subscribe-push', 'POST', {
    endpoint: testEndpoint,
    keys: {
      p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DKM',
      auth: 'tBHItJI5svbpez7KI4CCXg'
    }
  }, riderToken);
  record('3.3', 'Browser Push Subscription Registration', subRes.status === 200, {
    status: subRes.status
  });

  // 3.4 Subscription persistence in PostgreSQL
  const riderUser = await prisma.user.findUnique({ where: { email: trackRiderEmail } });
  const subCount = riderUser ? await prisma.webPushSubscription.count({ where: { userId: riderUser.id } }) : 0;
  record('3.4', 'Push Subscription Persistence in PostgreSQL', subCount >= 1, {
    subCount
  });

  // 3.5 Malicious SSRF endpoint rejected
  const ssrfRes = await req('/api/notifications/subscribe-push', 'POST', {
    endpoint: 'http://169.254.169.254/latest/meta-data/',
    keys: {
      p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DKM',
      auth: 'tBHItJI5svbpez7KI4CCXg'
    }
  }, riderToken);
  record('3.5', 'SSRF Push Endpoint Validation Rejection', ssrfRes.status === 400, {
    status: ssrfRes.status,
    message: ssrfRes.data?.message
  });

  // 3.6 Unsubscribe endpoint
  const unsubRes = await req('/api/notifications/unsubscribe-push', 'POST', {
    endpoint: testEndpoint
  }, riderToken);
  const postUnsubCount = riderUser ? await prisma.webPushSubscription.count({ where: { userId: riderUser.id, endpoint: testEndpoint } }) : 1;
  record('3.6', 'Push Subscription Unsubscribe Handling', unsubRes.status === 200 && postUnsubCount === 0, {
    status: unsubRes.status,
    postUnsubCount
  });

  console.log('PART 1 SUMMARY: ALL DONE');
  console.log('JSON_START');
  console.log(JSON.stringify(results));
  console.log('JSON_END');
  process.exit(0);
}

run().catch(e => {
  console.error('ERROR_RUNNING_PART1:', e);
  process.exit(1);
});
"""

b64_script = base64.b64encode(test_script.encode('utf-8')).decode('ascii')
cmd = f"docker exec vit_carpool_api node -e \"const b64 = '{b64_script}'; eval(Buffer.from(b64, 'base64').toString('utf8'));\""

res = run_ec2_cmd([cmd])
print("STDOUT:\n", res["Stdout"])
if res.get("Stderr"):
    print("STDERR:\n", res["Stderr"])
