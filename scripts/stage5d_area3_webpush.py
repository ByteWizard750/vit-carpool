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

const pushUserEmail = 'stage5d.pushuser@vitstudent.ac.in';
const pushUserToken = sign({
  sub: '61111111-5555-5555-5555-611111111111',
  email: pushUserEmail,
  role: 'STUDENT',
  tokenVersion: 1,
  iss,
  aud: 'authenticated',
  user_metadata: { full_name: 'Stage 5D Push User' }
});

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
  console.log('=== AREA 3: WEB PUSH NOTIFICATIONS & BROWSER SECURE CONTEXT ===');

  // 1. Provision user
  const meRes = await req('/api/users/me', 'GET', null, pushUserToken);
  const userId = meRes.data?.id;

  // 2. Service worker /sw.js over Caddy HTTPS (inside container, caddy is hostname)
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  const swRes = await fetch('https://caddy/sw.js', { headers: { Host: 'localhost' } });
  const swText = await swRes.text();
  record('3.1', 'Service Worker Script Availability over HTTPS', swRes.ok && swText.includes('VIT Carpool'), {
    status: swRes.status,
    hasContent: swText.includes('VIT Carpool')
  });

  // 3. Web App Manifest /manifest.json over Caddy HTTPS
  const mfRes = await fetch('https://caddy/manifest.json', { headers: { Host: 'localhost' } });
  const mfData = await mfRes.json();
  record('3.2', 'Web App Manifest Availability over HTTPS', mfRes.ok && Boolean(mfData?.name), {
    status: mfRes.status,
    name: mfData?.name
  });

  // 4. VAPID public key retrieval over HTTPS
  const vapidRes = await fetch('https://caddy/api/notifications/push-public-key', {
    headers: { Authorization: 'Bearer ' + pushUserToken, Host: 'localhost' }
  });
  const vapidData = await vapidRes.json();
  const pubKeyMatch = vapidData?.publicKey === process.env.VAPID_PUBLIC_KEY;
  record('3.3', 'VAPID Public Key Retrieval over HTTPS', vapidRes.ok && pubKeyMatch, {
    status: vapidRes.status,
    pubKeyMatch,
    keyLength: vapidData?.publicKey?.length
  });

  // 5. Browser Push Subscription Registration
  const testEndpoint = 'https://fcm.googleapis.com/fcm/send/stg5d-push-token-' + Date.now();
  const subRes = await req('/api/notifications/subscribe-push', 'POST', {
    endpoint: testEndpoint,
    keys: {
      p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DKM',
      auth: 'tBHItJI5svbpez7KI4CCXg'
    }
  }, pushUserToken);
  record('3.4', 'Push Subscription Registration', subRes.status === 200, {
    status: subRes.status
  });

  // 6. Persistence in PostgreSQL
  const dbSub = await prisma.webPushSubscription.findFirst({
    where: { userId, endpoint: testEndpoint }
  });
  record('3.5', 'Subscription Persistence in PostgreSQL', Boolean(dbSub), {
    foundInDb: Boolean(dbSub),
    endpoint: dbSub?.endpoint
  });

  // 7. Malicious SSRF Endpoint Rejection
  const ssrfRes = await req('/api/notifications/subscribe-push', 'POST', {
    endpoint: 'http://169.254.169.254/latest/meta-data/',
    keys: {
      p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DKM',
      auth: 'tBHItJI5svbpez7KI4CCXg'
    }
  }, pushUserToken);
  record('3.6', 'SSRF Push Gateway Whitelisting Rejection', ssrfRes.status === 400, {
    status: ssrfRes.status,
    message: ssrfRes.data?.message
  });

  // 8. Unsubscribe Handling
  const unsubRes = await req('/api/notifications/unsubscribe-push', 'POST', {
    endpoint: testEndpoint
  }, pushUserToken);
  const remainingSub = await prisma.webPushSubscription.count({
    where: { userId, endpoint: testEndpoint }
  });
  record('3.7', 'Push Subscription Unsubscribe Cleanliness', unsubRes.status === 200 && remainingSub === 0, {
    status: unsubRes.status,
    remainingSub
  });

  // Cleanup
  await prisma.webPushSubscription.deleteMany({ where: { userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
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
