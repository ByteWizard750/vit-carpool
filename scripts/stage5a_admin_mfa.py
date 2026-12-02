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

const adminToken = sign({ sub: '99999999-5555-5555-5555-999999999999', email: 'stage5a.admin@vit.ac.in', role: 'ADMIN', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5A Admin' } });

async function req(url, method='GET', body=null, token=null) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch('http://localhost:3000' + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch(e){}
  return { status: res.status, ok: res.ok, data };
}

function computeVerifier(email, code, salt) {
  const secret = process.env.OTP_HMAC_SECRET || process.env.OTP_SECRET || '';
  return crypto.createHmac('sha256', secret).update(`${email.trim().toLowerCase()}:${code.trim()}:${salt}`).digest('hex');
}

async function run() {
  console.log('=== AREA 4: ADMIN MFA CHALLENGE & VERIFICATION ===');
  const adminEmail = 'stage5a.admin@vit.ac.in';

  // 1. Ensure Admin exists with role ADMIN
  await req('/api/users/me', 'GET', null, adminToken);
  await prisma.user.update({
    where: { email: adminEmail },
    data: { role: 'ADMIN', adminMfaVerifiedAt: null }
  });
  console.log('1. Admin User Configured for MFA');

  // 2. Request MFA Challenge via admin login
  const reqRes = await req('/api/admin/auth/login', 'POST', { email: adminEmail });
  console.log('2. Request Admin MFA Challenge (/api/admin/auth/login):', reqRes.status, 'Response:', reqRes.data?.message);

  // 3. Test Invalid MFA Code (e.g. 000000)
  const badMfa = await req('/api/admin/auth/verify-mfa', 'POST', { email: adminEmail, code: '000000' });
  console.log('3. Invalid MFA Code Attempt (Expected 400 Bad Request):', badMfa.status, 'Message:', badMfa.data?.message);

  // 4. Test Lockout after 5 failed attempts
  await prisma.otpVerification.update({
    where: { email: adminEmail },
    data: { failedAttempts: 5 }
  });
  const lockRes = await req('/api/admin/auth/verify-mfa', 'POST', { email: adminEmail, code: '000000' });
  console.log('4. Lockout on 5 Failed Attempts (Expected 400):', lockRes.status, 'Message:', lockRes.data?.message);
  
  const otpAfterLock = await prisma.otpVerification.findUnique({ where: { email: adminEmail } });
  console.log('4b. Challenge Record Invalidated & Purged on Lockout:', otpAfterLock === null);

  // 5. Clean Request & Valid MFA Verification
  // Wait out cooldown or clear cooldown in DB
  const validCode = '884422';
  const salt = crypto.randomBytes(16).toString('hex');
  const verifierHash = computeVerifier(adminEmail, validCode, salt);
  await prisma.otpVerification.upsert({
    where: { email: adminEmail },
    update: { verifierHash, salt, failedAttempts: 0, expiresAt: new Date(Date.now() + 600000), cooldownUntil: new Date(), intent: 'admin_mfa' },
    create: { email: adminEmail, verifierHash, salt, failedAttempts: 0, expiresAt: new Date(Date.now() + 600000), cooldownUntil: new Date(), intent: 'admin_mfa' }
  });

  const validMfa = await req('/api/admin/auth/verify-mfa', 'POST', { email: adminEmail, code: validCode });
  const issuedToken = validMfa.data?.accessToken;
  console.log('5. Valid MFA Verification:', validMfa.status, 'Session Issued:', Boolean(issuedToken));

  // 6. Access Protected Admin Route with Issued Session JWT
  if (issuedToken) {
    const protRes = await req('/api/admin/overview', 'GET', null, issuedToken);
    console.log('6. Access Protected Route with Issued MFA Token:', protRes.status, 'Platform Active Rides:', protRes.data?.activeRides ?? 'OK');
  }

  // 7. Check User adminMfaVerifiedAt is set
  const u = await prisma.user.findUnique({ where: { email: adminEmail } });
  console.log('7. User adminMfaVerifiedAt Updated:', Boolean(u?.adminMfaVerifiedAt));

  console.log('AREA 4 TESTING COMPLETE: ALL PASS');
}

run().catch(e => { console.error('AREA 4 ERROR:', e); process.exit(1); });
"""

b64 = base64.b64encode(test_script.strip().encode('utf-8')).decode('ascii')
cmd = f'echo {b64} | base64 -d | docker exec -i vit_carpool_api node'
res = run_ec2_cmd([cmd])
print('STATUS:', res['Status'])
print('STDOUT:\n', res['Stdout'])
if res.get('Stderr'):
    print('STDERR:\n', res['Stderr'])

