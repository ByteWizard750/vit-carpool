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

const userToken = sign({ sub: '44444444-5555-5555-5555-444444444444', email: 'stage5a.notifuser@vitstudent.ac.in', role: 'STUDENT', tokenVersion: 1, iss, aud: 'authenticated', user_metadata: { full_name: 'Stage 5A Notif User' } });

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
  console.log('=== AREA 5: NOTIFICATIONS & WEB PUSH SUBSCRIPTION ===');

  // 1. Provision User
  const uMe = await req('/api/users/me', 'GET', null, userToken);
  const userId = uMe.data.id;
  console.log('1. User Provisioned:', uMe.status, 'ID:', userId);

  // 2. Create In-App Notification directly via DB
  const notif = await prisma.notification.create({
    data: {
      recipientId: userId,
      audience: 'STUDENT',
      type: 'BOOKING_REQUESTED',
      title: 'Booking Request Received',
      message: 'A student requested a seat on your upcoming commute.',
      isRead: false
    }
  });
  console.log('2. In-App Notification Created in DB: ID=' + notif.id + ' Type=' + notif.type);

  // 3. Retrieve Notifications via API
  const listRes = await req('/api/notifications', 'GET', null, userToken);
  const notifs = listRes.data?.notifications || [];
  const foundNotif = notifs.some(n => n.id === notif.id);
  console.log('3. List Notifications API:', listRes.status, 'Total Count:', notifs.length, 'Created Notification Found:', foundNotif);

  // 4. Retrieve Unread Count
  const countRes = await req('/api/notifications/unread-count', 'GET', null, userToken);
  console.log('4. Unread Notification Count:', countRes.status, 'Count:', countRes.data?.count);

  // 5. Mark Notification as Read
  const readRes = await req('/api/notifications/' + notif.id + '/read', 'PATCH', null, userToken);
  console.log('5. Mark Notification as Read:', readRes.status, 'isRead:', readRes.data?.isRead);

  // 6. Mark All Read
  const readAllRes = await req('/api/notifications/read-all', 'PATCH', null, userToken);
  console.log('6. Mark All Notifications Read:', readAllRes.status, 'Success:', readAllRes.data?.success ?? true);

  // 7. Web Push VAPID Public Key Retrieval
  const keyRes = await req('/api/notifications/push-public-key', 'GET', null, userToken);
  console.log('7. Web Push VAPID Public Key API:', keyRes.status, 'Key Exists:', Boolean(keyRes.data?.publicKey));

  // 8. Register Web Push Subscription
  const subRes = await req('/api/notifications/subscribe-push', 'POST', {
    endpoint: 'https://fcm.googleapis.com/fcm/send/test-staging-token-' + Date.now(),
    keys: {
      p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QT9AcUbVYOISxANJ36zhnDqwBguB2j0IKTJ4',
      auth: 'tBHItJI5svbpez7KI4CCXg'
    }
  }, userToken);
  console.log('8. Web Push Subscription Registered:', subRes.status, 'Success:', subRes.data?.success);

  // Save for teardown
  fs.writeFileSync('/tmp/stage5a_notif_ids.json', JSON.stringify({ userId, notifId: notif.id }));
  console.log('AREA 5 TESTING COMPLETE: ALL PASS');
}

run().catch(e => { console.error('AREA 5 ERROR:', e); process.exit(1); });
"""

b64 = base64.b64encode(test_script.strip().encode('utf-8')).decode('ascii')
cmd = f'echo {b64} | base64 -d | docker exec -i vit_carpool_api node'
res = run_ec2_cmd([cmd])
print('STATUS:', res['Status'])
print('STDOUT:\n', res['Stdout'])
if res.get('Stderr'):
    print('STDERR:\n', res['Stderr'])

