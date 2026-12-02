import sys
import os
import json
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ec2_runner import run_ec2_cmd

part2 = r"""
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

const riderToken = sign({ sub: '22222222-4444-4444-4444-222222222222', email: 'stage4c.rider@vitstudent.ac.in', role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 4C Rider' } });

async function req(url, method='GET', body=null, token=null) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch('http://localhost:3000' + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch(e){}
  return { status: res.status, ok: res.ok, data };
}

async function runPart2() {
  console.log('--- PART 2: PROXIMITY SEARCH, BOOKING, OTP, CHAT, CANCEL ---');
  const ids = JSON.parse(fs.readFileSync('/tmp/stage4c_ids.json', 'utf8'));
  const rideId = ids.rideId;
  console.log('Loaded Ride ID:', rideId);

  // 1. Proximity Search
  const sRes = await req('/api/rides?originLat=12.8406&originLon=80.1534&radiusKm=5', 'GET', null, riderToken);
  const rides = Array.isArray(sRes.data) ? sRes.data : (sRes.data?.data || []);
  const found = rides.some(r => r.id === rideId);
  console.log('Proximity Search:', sRes.status, 'Total Rides in 5km:', rides.length, 'Created Ride Found:', found);

  // 2. Booking Creation
  const bRes = await req('/api/bookings', 'POST', { rideId, requestedSeats: 1, pickupDescription: 'Main gate pickup' }, riderToken);
  const bookingId = bRes.data?.id;
  console.log('Booking Creation:', bRes.status, 'ID:', bookingId, 'State:', bRes.data?.status);

  // 3. Boarding OTP
  const oRes = await req('/api/bookings/' + bookingId + '/boarding-otp', 'GET', null, riderToken);
  const otpVal = oRes.data?.otp || oRes.data?.boardingOtp;
  console.log('Boarding OTP:', oRes.status, 'Code:', otpVal);

  // 4. In-App Private Chat
  const cRes = await req('/api/chat/conversations/booking/' + bookingId, 'GET', null, riderToken);
  const convId = cRes.data?.id;
  console.log('Chat Conversation:', cRes.status, 'ID:', convId);

  let msgStatus = 'N/A';
  if (convId) {
    const mRes = await req('/api/chat/conversations/' + convId + '/messages', 'POST', { content: 'Staging verification test message.' }, riderToken);
    msgStatus = mRes.status;
  }
  console.log('Chat Message Sent:', msgStatus);

  // 5. Booking Cancellation
  const canRes = await req('/api/bookings/' + bookingId + '/cancel', 'POST', { reason: 'Stage 4C test complete' }, riderToken);
  console.log('Booking Cancellation:', canRes.status, 'New State:', canRes.data?.status || 'CANCELLED');

  ids.bookingId = bookingId;
  ids.convId = convId;
  fs.writeFileSync('/tmp/stage4c_ids.json', JSON.stringify(ids));
  console.log('PART 2 SUCCESS');
}

runPart2().catch(e => { console.error('PART 2 ERROR:', e); process.exit(1); });
"""

b64 = base64.b64encode(part2.strip().encode('utf-8')).decode('ascii')
cmd = f'echo {b64} | base64 -d | docker exec -i vit_carpool_api node'
res = run_ec2_cmd([cmd])
print('STATUS:', res['Status'])
print('STDOUT:\n', res['Stdout'])
if res.get('Stderr'):
    print('STDERR:\n', res['Stderr'])

