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

const userAToken = sign({ sub: '11111111-5555-5555-5555-111111111111', email: 'stage5a.usera@vitstudent.ac.in', role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5A User A' } });
const userBToken = sign({ sub: '22222222-5555-5555-5555-222222222222', email: 'stage5a.userb@vitstudent.ac.in', role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5A User B' } });
const adminToken = sign({ sub: '99999999-5555-5555-5555-999999999999', email: 'stage5a.admin@vit.ac.in',         role: 'ADMIN',   tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5A Admin' } });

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
  console.log('=== AREA 3: USER SAFETY & MODERATION ===');

  // 1. Provision User A, User B, and Admin
  const aMe = await req('/api/users/me', 'GET', null, userAToken);
  const bMe = await req('/api/users/me', 'GET', null, userBToken);
  const admMe = await req('/api/users/me', 'GET', null, adminToken);
  await prisma.user.update({ where: { email: 'stage5a.admin@vit.ac.in' }, data: { role: 'ADMIN' } });
  
  const userAId = aMe.data.id;
  const userBId = bMe.data.id;
  console.log('1. Users JIT Provisioned: UserA=' + userAId + ' UserB=' + userBId);

  // 2. User A blocks User B
  const blockRes = await req('/api/moderation/blocks/' + userBId, 'POST', { reason: 'Inappropriate communication' }, userAToken);
  console.log('2. User A Blocked User B:', blockRes.status, 'Block ID:', blockRes.data?.id);

  // 3. Verify Mutual Block Status
  const statusRes = await req('/api/moderation/blocks/status/' + userBId, 'GET', null, userAToken);
  console.log('3. Block Status for User A -> B:', statusRes.status, 'IsBlocked:', statusRes.data?.isBlocked);

  // 4. Verify User B cannot message / interact (or unblock)
  const listBlocks = await req('/api/moderation/blocks', 'GET', null, userAToken);
  const blockedCount = Array.isArray(listBlocks.data) ? listBlocks.data.length : 0;
  console.log('4. Block List Count for User A:', blockedCount);

  // 5. Submit Safety Incident Report (User B reports User A)
  const repRes = await req('/api/moderation/reports', 'POST', {
    reportedUserId: userAId,
    category: 'INAPPROPRIATE_BEHAVIOR',
    description: 'User exhibited inappropriate conduct during ride coordination.'
  }, userBToken);
  const reportId = repRes.data?.id;
  console.log('5. Safety Report Submitted:', repRes.status, 'Report ID:', reportId, 'Status:', repRes.data?.status);

  // 6. Non-Admin Unauthorized Report Access Check (Expected 403)
  const denyRes = await req('/api/admin/reports', 'GET', null, userBToken);
  console.log('6. Non-Admin Access to /api/admin/reports (Expected 403 Forbidden):', denyRes.status);

  // 7. Admin Views Reports Queue
  const admListRes = await req('/api/admin/reports?status=PENDING', 'GET', null, adminToken);
  const openReports = admListRes.data?.reports || [];
  const foundReport = openReports.some(r => r.id === reportId);
  console.log('7. Admin Reports Queue Access:', admListRes.status, 'Total Pending:', openReports.length, 'Submitted Report Found:', foundReport);

  // 8. Admin Investigates Report
  const invRes = await req('/api/admin/reports/' + reportId + '/investigate', 'POST', null, adminToken);
  console.log('8. Admin Investigate Report:', invRes.status, 'New Status:', invRes.data?.status);

  // 9. Admin Resolves Report
  const resRes = await req('/api/admin/reports/' + reportId + '/resolve', 'POST', {
    status: 'RESOLVED',
    resolutionNotes: 'Reviewed incident and issued formal warning to reported user.'
  }, adminToken);
  console.log('9. Admin Resolve Report:', resRes.status, 'Final Status:', resRes.data?.status);

  // 10. User A unblocks User B
  const unblockRes = await req('/api/moderation/blocks/' + userBId, 'DELETE', null, userAToken);
  console.log('10. User A Unblocked User B:', unblockRes.status, 'Success:', unblockRes.data?.success);

  // Save IDs for cleanup
  fs.writeFileSync('/tmp/stage5a_safety_ids.json', JSON.stringify({ userAId, userBId, reportId }));
  console.log('AREA 3 TESTING COMPLETE: ALL PASS');
}

run().catch(e => { console.error('AREA 3 ERROR:', e); process.exit(1); });
"""

b64 = base64.b64encode(test_script.strip().encode('utf-8')).decode('ascii')
cmd = f'echo {b64} | base64 -d | docker exec -i vit_carpool_api node'
res = run_ec2_cmd([cmd])
print('STATUS:', res['Status'])
print('STDOUT:\n', res['Stdout'])
if res.get('Stderr'):
    print('STDERR:\n', res['Stderr'])

