import sys
import os
import json
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ec2_runner import run_ec2_cmd

step3a = r"""
const crypto = require('crypto');
const fs = require('fs');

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
  console.log('--- PART 3A: PROXIMITY SEARCH & BOARDING OTP WORKFLOW ---');
  const ids = JSON.parse(fs.readFileSync('/tmp/stage4c_ids.json', 'utf8'));
  const rideId = ids.rideId;

  // 1. PostGIS Proximity Search
  const sRes = await req('/api/rides?originLat=12.8406&originLon=80.1534&radiusKm=5', 'GET', null, riderToken);
  const rides = sRes.data?.rides || [];
  const found = rides.some(r => r.id === rideId);
  console.log('1. Proximity Search:', sRes.status, 'Rides Count:', rides.length, 'Ride Found:', found);

  // 2. New Booking
  const bRes = await req('/api/bookings', 'POST', { rideId, requestedSeats: 1, pickupDescription: 'Main gate' }, riderToken);
  const bookingId = bRes.data?.id;
  console.log('2. New Booking:', bRes.status, 'ID:', bookingId, 'State:', bRes.data?.status);

  // 3. Driver Approval
  const appRes = await req('/api/bookings/' + bookingId + '/approve', 'POST', null, driverToken);
  console.log('3. Driver Approval:', appRes.status, 'State:', appRes.data?.status);

  // 4. Boarding OTP
  const otpRes = await req('/api/bookings/' + bookingId + '/boarding-otp', 'GET', null, riderToken);
  const otpVal = otpRes.data?.otp || otpRes.data?.boardingOtp;
  console.log('4. Boarding OTP:', otpRes.status, 'Code:', otpVal);

  ids.bookingId = bookingId;
  fs.writeFileSync('/tmp/stage4c_ids.json', JSON.stringify(ids));
  console.log('PART 3A SUCCESS');
}

run().catch(e => { console.error('ERROR:', e); process.exit(1); });
"""

b64 = base64.b64encode(step3a.strip().encode('utf-8')).decode('ascii')
cmd = f'echo {b64} | base64 -d | docker exec -i vit_carpool_api node'
res = run_ec2_cmd([cmd])
print('STATUS:', res['Status'])
print('STDOUT:\n', res['Stdout'])
if res.get('Stderr'):
    print('STDERR:\n', res['Stderr'])

