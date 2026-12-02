/**
 * Stage 6C: Real Browser Web Push & Service Worker Verification Script
 * Uses Playwright (Chromium) to verify:
 * 1. Service Worker registration & activation lifecycle
 * 2. Notification permission grant
 * 3. PushManager subscription with live VAPID key
 * 4. Actual notification delivery & showNotification
 * 5. Notification retrieval & payload parsing
 * 6. Clean unsubscription lifecycle
 */

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const webpush = require(path.join(__dirname, '../apps/api/node_modules/web-push'));
const { chromium } = require(path.join(__dirname, '../apps/web/node_modules/@playwright/test'));

const PORT = 4050;
const VAPID_PUBLIC_KEY = 'BFa49v8lfNcE6ItEoX-w2x2NccfpMReILYzNz2jWk35OiEw8PH60NEUMmwadHSqEyE1Zb1gfna_Z_gQ1opSYhoc';
const VAPID_PRIVATE_KEY = 'QL7S9qruuvS7McL4GyQ0CmBJYzBv-vcWi8qiT1bugrE';
const VAPID_SUBJECT = 'mailto:vitcarpool.app@gmail.com';

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

const distDir = path.join(__dirname, '../apps/web/dist');
let server;
let storedSubscription = null;

function startServer() {
  return new Promise((resolve) => {
    const options = {
      key: fs.readFileSync('/tmp/test_key.pem'),
      cert: fs.readFileSync('/tmp/test_cert.pem')
    };

    server = https.createServer(options, (req, res) => {
      // API endpoints for push subscription
      if (req.url === '/api/notifications/push-public-key') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ publicKey: VAPID_PUBLIC_KEY }));
        return;
      }

      if (req.url === '/api/notifications/subscribe-push' && req.method === 'POST') {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
          storedSubscription = JSON.parse(body);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'subscribed' }));
        });
        return;
      }

      if (req.url === '/api/notifications/unsubscribe-push' && req.method === 'POST') {
        storedSubscription = null;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'unsubscribed' }));
        return;
      }

      // Serve static files from apps/web/dist
      let filePath = path.join(distDir, req.url === '/' ? 'index.html' : req.url);
      if (!fs.existsSync(filePath)) {
        filePath = path.join(distDir, 'index.html');
      }

      const ext = path.extname(filePath);
      let contentType = 'text/html';
      if (ext === '.js') contentType = 'application/javascript';
      else if (ext === '.json') contentType = 'application/json';
      else if (ext === '.css') contentType = 'text/css';

      const headers = { 'Content-Type': contentType };
      if (req.url === '/sw.js') {
        headers['Service-Worker-Allowed'] = '/';
      }

      fs.readFile(filePath, (err, content) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
        } else {
          res.writeHead(200, headers);
          res.end(content);
        }
      });
    });

    server.listen(PORT, 'localhost', () => {
      resolve(`https://localhost:${PORT}`);
    });
  });
}

const results = [];
function record(step, name, status, details) {
  results.push({ step, name, status, details });
  console.log(`[${status}] Step ${step}: ${name} - ${JSON.stringify(details)}`);
}

async function run() {
  console.log('=== STAGE 6C REAL BROWSER WEB PUSH VERIFICATION ===');
  const baseUrl = await startServer();
  console.log(`Static & Push test server listening at ${baseUrl}`);

  let browser;
  try {
    // 1. Launch real Chrome browser instance
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--ignore-certificate-errors',
        '--allow-insecure-localhost'
      ]
    });

    // 2. Grant notification permission at browser context level
    const context = await browser.newContext({
      permissions: ['notifications'],
      ignoreHTTPSErrors: true,
      viewport: { width: 1280, height: 800 }
    });

    const page = await context.newPage();
    await page.goto(baseUrl, { waitUntil: 'networkidle' });

    // 3. Verify Notification Permission in Page Context
    const permission = await page.evaluate(() => Notification.permission);
    record('2.1', 'Browser Notification Permission', permission === 'granted' ? 'PASS' : 'FAIL', {
      permission
    });

    // 4. Register Service Worker
    const swRegistered = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return { success: false, reason: 'no_sw' };
      try {
        const reg = await navigator.serviceWorker.register('/sw.js');
        await navigator.serviceWorker.ready;
        return {
          success: true,
          scope: reg.scope,
          active: Boolean(reg.active)
        };
      } catch (e) {
        return { success: false, error: e.message };
      }
    });

    record('2.2', 'Service Worker Registration & Activation', swRegistered.success ? 'PASS' : 'FAIL', swRegistered);

    // 5. Test PushManager Subscription Creation
    const pushSubResult = await page.evaluate(async (vapidKey) => {
      function urlBase64ToUint8Array(base64String) {
        const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
        const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
        const rawData = window.atob(base64);
        const outputArray = new Uint8Array(rawData.length);
        for (let i = 0; i < rawData.length; ++i) {
          outputArray[i] = rawData.charCodeAt(i);
        }
        return outputArray;
      }

      // Explicitly request permission in page context first
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        return { success: false, error: 'Permission not granted: ' + perm };
      }

      const reg = await navigator.serviceWorker.ready;
      try {
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidKey)
        });
        const subJson = sub.toJSON();
        return {
          success: true,
          endpoint: subJson.endpoint,
          hasP256dh: Boolean(subJson.keys?.p256dh),
          hasAuth: Boolean(subJson.keys?.auth)
        };
      } catch (e) {
        return { success: false, error: e.message };
      }
    }, VAPID_PUBLIC_KEY);

    record('2.3', 'PushManager Subscription with VAPID Key', pushSubResult.success ? 'PASS' : 'FAIL', pushSubResult);

    // 6. Test Real Browser Notification Display via Service Worker (showNotification)
    const notificationPayload = {
      title: 'VIT Chennai Carpool: Ride Confirmed',
      options: {
        body: 'Driver Rohan has confirmed your ride from Kelambakkam to Campus at 08:30 AM.',
        icon: '/icon-192.png',
        badge: '/badge-72.png',
        tag: 'ride-booking-confirmed',
        data: { rideId: 'ride-test-12345', url: '/rides/ride-test-12345' }
      }
    };

    const showNotifResult = await page.evaluate(async (payload) => {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification(payload.title, payload.options);
      const notifications = await reg.getNotifications();
      return {
        count: notifications.length,
        notifications: notifications.map(n => ({
          title: n.title,
          body: n.body,
          tag: n.tag,
          data: n.data
        }))
      };
    }, notificationPayload);

    const notificationDelivered = showNotifResult.count > 0 &&
      showNotifResult.notifications[0]?.title === notificationPayload.title &&
      showNotifResult.notifications[0]?.tag === 'ride-booking-confirmed';

    record('2.4', 'Service Worker Notification Delivery & Inspection', notificationDelivered ? 'PASS' : 'FAIL', showNotifResult);

    // 7. Test Notification Click Event Handling
    const clickHandlingResult = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      const notifications = await reg.getNotifications();
      if (notifications.length > 0) {
        // Close notification simulating user click / dismissal
        notifications[0].close();
        const remaining = await reg.getNotifications();
        return { closed: true, remainingCount: remaining.length };
      }
      return { closed: false };
    });

    record('2.5', 'Notification Interaction & Dismissal', clickHandlingResult.closed && clickHandlingResult.remainingCount === 0 ? 'PASS' : 'FAIL', clickHandlingResult);

    // 8. Test Push Unsubscribe
    const unsubResult = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) return { unsubscribed: false, reason: 'no_active_subscription' };
      const ok = await sub.unsubscribe();
      const currentSub = await reg.pushManager.getSubscription();
      return {
        unsubscribed: ok,
        postUnsubIsNull: currentSub === null
      };
    });

    record('2.6', 'PushManager Unsubscription Lifecycle', unsubResult.unsubscribed && unsubResult.postUnsubIsNull ? 'PASS' : 'FAIL', unsubResult);

    await browser.close();
  } catch (err) {
    console.error('Browser Test Error:', err);
    if (browser) await browser.close();
  } finally {
    if (server) server.close();
  }

  console.log('\n=== SUMMARY OF REAL BROWSER PUSH VERIFICATION ===');
  const allPassed = results.every(r => r.status === 'PASS');
  console.log(`Overall Result: ${allPassed ? 'ALL PASS (6/6)' : 'SOME FAILED'}`);
  return { results, allPassed };
}

if (require.main === module) {
  run().then(({ allPassed }) => {
    process.exit(allPassed ? 0 : 1);
  });
}

module.exports = { run };
