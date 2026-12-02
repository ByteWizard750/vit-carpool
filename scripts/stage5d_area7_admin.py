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
  console.log('=== AREA 7: ADMIN SECURITY, 2FA CHALLENGE & AUDIT LOG IMMUTABILITY ===');

  const adminEmail = `stage5d.admin7.${Date.now()}@vitstudent.ac.in`;
  const adminAuthId = crypto.randomUUID();

  // Create temporary Admin user directly in DB
  const adminUser = await prisma.user.create({
    data: {
      authUserId: adminAuthId,
      email: adminEmail,
      fullName: 'Stage 5D Security Admin',
      role: 'ADMIN',
      audience: 'STUDENT',
      verificationStatus: 'VERIFIED',
      verificationMethod: 'AUTOMATIC_EMAIL',
      verifiedAt: new Date()
    }
  });

  // 7.1 Admin MFA Challenge Dispatch
  const loginRes = await req('/api/admin/auth/login', 'POST', { email: adminEmail });
  record('7.1', 'Admin MFA Challenge Dispatch (POST /api/admin/auth/login)', loginRes.status === 200 && loginRes.data?.requiresMfa === true, {
    status: loginRes.status,
    requiresMfa: loginRes.data?.requiresMfa
  });

  // 7.2 Invalid MFA Challenge Code Rejection (400 Bad Request)
  const invalidMfaRes = await req('/api/admin/auth/verify-mfa', 'POST', {
    email: adminEmail,
    code: '000000'
  });
  record('7.2', 'Invalid MFA Code Rejection (400 Bad Request)', invalidMfaRes.status === 400, {
    status: invalidMfaRes.status,
    message: invalidMfaRes.data?.message
  });

  // 7.3 Attempt Counter & Lockout Tracking
  const otpRecord = await prisma.otpVerification.findUnique({ where: { email: adminEmail } });
  record('7.3', 'MFA Failed Attempts Counter Increment', otpRecord?.failedAttempts === 1, {
    failedAttempts: otpRecord?.failedAttempts
  });

  // 7.4 Cryptographic Salted HMAC-SHA256 Verification & Session Issuance
  const otpSecret = (process.env.OTP_HMAC_SECRET || '').trim();
  const knownCode = '654321';
  const newSalt = crypto.randomBytes(16).toString('hex');
  const validHash = crypto.createHmac('sha256', otpSecret)
    .update(`${adminEmail}:${knownCode}:${newSalt}`)
    .digest('hex');

  await prisma.otpVerification.update({
    where: { email: adminEmail },
    data: {
      verifierHash: validHash,
      salt: newSalt,
      failedAttempts: 0,
      expiresAt: new Date(Date.now() + 300000)
    }
  });

  const validMfaRes = await req('/api/admin/auth/verify-mfa', 'POST', {
    email: adminEmail,
    code: knownCode
  });
  const adminToken = validMfaRes.data?.token;
  const adminRole = validMfaRes.data?.user?.role;
  record('7.4', 'Salted HMAC-SHA256 MFA Verification & Session Issuance', validMfaRes.status === 200 && !!adminToken, {
    status: validMfaRes.status,
    role: adminRole,
    hasToken: !!adminToken
  });

  // 7.5 Admin RBAC Protected Endpoint Access (GET /api/admin/reports)
  let adminReportsAccessOk = false;
  if (adminToken) {
    const reportsRes = await req('/api/admin/reports', 'GET', null, adminToken);
    adminReportsAccessOk = (reportsRes.status === 200 && Array.isArray(reportsRes.data?.reports));
    record('7.5', 'Admin RBAC Protected Incident Queue Access (200 OK)', adminReportsAccessOk, {
      status: reportsRes.status,
      count: reportsRes.data?.reports?.length,
      total: reportsRes.data?.total
    });
  }

  // 7.6 Append-Only Audit Log Database Trigger Immutability
  let triggerEnforced = false;
  let triggerException = '';
  const testAuditId = crypto.randomUUID();

  // Insert a test audit record directly
  await prisma.$executeRawUnsafe(`
    INSERT INTO audit_logs (id, actor_id, actor_role, action, target_type, target_id, changes, created_at)
    VALUES ('${testAuditId}', '${adminUser.id}', 'ADMIN', 'SECURITY_TEST_AUDIT', 'SYSTEM', '${testAuditId}', '{}'::jsonb, NOW())
  `);

  try {
    // Attempt deletion - must be aborted by trg_audit_log_immutable trigger
    await prisma.$executeRawUnsafe(`DELETE FROM audit_logs WHERE id = '${testAuditId}'`);
  } catch (err) {
    triggerException = err.message || '';
    triggerEnforced = triggerException.includes('Audit log records are append-only');
  }

  record('7.6', 'PostgreSQL Immutability Trigger Enforced on audit_logs', triggerEnforced, {
    triggerEnforced,
    exceptionMatch: triggerEnforced
  });

  // Teardown admin user
  await prisma.user.delete({ where: { id: adminUser.id } }).catch(() => {});
  await prisma.otpVerification.deleteMany({ where: { email: adminEmail } }).catch(() => {});

  console.log('AREA 7 COMPLETED SUCCESSFULLY');
}

run().catch(e => {
  console.error('AREA 7 ERROR:', e);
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
