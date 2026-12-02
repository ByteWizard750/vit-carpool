import * as fs from 'fs';
import * as path from 'path';

// Load .env natively
if (fs.existsSync('.env')) {
  const envContent = fs.readFileSync('.env', 'utf8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^([^=]+)=(.*)$/);
    if (match) {
      const key = match[1].trim();
      const val = match[2].trim().replace(/^["']|["']$/g, '');
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

import * as crypto from 'crypto';
import { PrismaClient, UserRole, VerificationStatus, VerificationMethod, Audience } from '../packages/db/src';
import { validatePushEndpoint } from '../apps/api/src/modules/notifications/push-endpoint.validator';
import { validateEnv } from '../apps/api/src/config/env.validation';
import { BoardingOtpService } from '../apps/api/src/modules/bookings/boarding-otp.service';
import { AdminAuthService } from '../apps/api/src/modules/admin/admin-auth.service';
import { ConfigService } from '@nestjs/config';

const API_BASE = 'http://localhost:3000';
const prisma = new PrismaClient();

interface VerificationResult {
  category: string;
  test: string;
  status: 'PASS' | 'FAIL';
  details: string;
}

const results: VerificationResult[] = [];

function record(category: string, test: string, status: 'PASS' | 'FAIL', details: string) {
  results.push({ category, test, status, details });
  const icon = status === 'PASS' ? '✅' : '❌';
  console.log(`${icon} [${category}] ${test}: ${details}`);
}

async function run() {
  console.log('================================================================');
  console.log('🚀 VIT CARPOOL — INDEPENDENT SECURITY REMEDIATION VERIFICATION');
  console.log('================================================================\n');

  // ===========================================================================
  // 1. JWT LOGOUT & SESSION INVALIDATION
  // ===========================================================================
  console.log('--- 1. JWT Logout & Session Invalidation ---');
  const studentEmail = `verify.jwt.${Date.now()}@vitstudent.ac.in`;

  // 1.1 Login and obtain JWT
  const loginRes1 = await fetch(`${API_BASE}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: studentEmail, fullName: 'JWT Verification Student' }),
  });
  const loginData1 = await loginRes1.json();
  const jwt1 = loginData1.token;

  if (loginRes1.status === 201 && jwt1) {
    record('JWT_LOGOUT', 'Obtain Initial Valid JWT', 'PASS', `JWT1 acquired (HTTP ${loginRes1.status})`);
  } else {
    record('JWT_LOGOUT', 'Obtain Initial Valid JWT', 'FAIL', `Failed to obtain JWT (HTTP ${loginRes1.status})`);
  }

  // 1.2 Verify access to protected endpoint
  const meRes1 = await fetch(`${API_BASE}/api/users/me`, {
    headers: { Authorization: `Bearer ${jwt1}` },
  });
  if (meRes1.status === 200) {
    record('JWT_LOGOUT', 'Access Protected Endpoint with JWT1', 'PASS', 'GET /api/users/me returned HTTP 200');
  } else {
    record('JWT_LOGOUT', 'Access Protected Endpoint with JWT1', 'FAIL', `Returned HTTP ${meRes1.status}`);
  }

  // 1.3 Obtain concurrent second JWT for same user (to test multi-session invalidation)
  const loginRes2 = await fetch(`${API_BASE}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: studentEmail, fullName: 'JWT Verification Student' }),
  });
  const loginData2 = await loginRes2.json();
  const jwt2 = loginData2.token;

  const meRes2Before = await fetch(`${API_BASE}/api/users/me`, {
    headers: { Authorization: `Bearer ${jwt2}` },
  });
  if (meRes2Before.status === 200) {
    record('JWT_LOGOUT', 'Access with Concurrent JWT2', 'PASS', 'Concurrent session JWT2 active (HTTP 200)');
  } else {
    record('JWT_LOGOUT', 'Access with Concurrent JWT2', 'FAIL', `JWT2 inactive (HTTP ${meRes2Before.status})`);
  }

  // Pause to ensure logout timestamp > token iat
  await new Promise((r) => setTimeout(r, 1100));

  // 1.4 Call logout
  const logoutRes = await fetch(`${API_BASE}/api/auth/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt1}` },
  });
  const logoutData = await logoutRes.json();
  if (logoutRes.status === 200 || logoutRes.status === 201) {
    record('JWT_LOGOUT', 'POST /api/auth/logout', 'PASS', `Logout successful: "${logoutData.message}"`);
  } else {
    record('JWT_LOGOUT', 'POST /api/auth/logout', 'FAIL', `Logout failed (HTTP ${logoutRes.status})`);
  }

  // 1.5 Verify previous JWT receives HTTP 401
  const meRes1After = await fetch(`${API_BASE}/api/users/me`, {
    headers: { Authorization: `Bearer ${jwt1}` },
  });
  const meData1After = await meRes1After.json();
  if (meRes1After.status === 401 && /expired due to logout/i.test(meData1After.message)) {
    record('JWT_LOGOUT', 'Revocation of Logged-out JWT1', 'PASS', `Rejected with HTTP 401: "${meData1After.message}"`);
  } else {
    record('JWT_LOGOUT', 'Revocation of Logged-out JWT1', 'FAIL', `Expected HTTP 401, got ${meRes1After.status}`);
  }

  // 1.6 Check whether logout invalidates all sessions or only current session
  const meRes2After = await fetch(`${API_BASE}/api/users/me`, {
    headers: { Authorization: `Bearer ${jwt2}` },
  });
  if (meRes2After.status === 401) {
    record('JWT_LOGOUT', 'Scope of Invalidation', 'PASS', 'All sessions issued prior to logout are invalidated (HTTP 401)');
  } else {
    record('JWT_LOGOUT', 'Scope of Invalidation', 'FAIL', `Concurrent session was not invalidated (HTTP ${meRes2After.status})`);
  }

  // 1.7 Log in again and verify new JWT works
  const loginRes3 = await fetch(`${API_BASE}/api/auth/dev-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: studentEmail, fullName: 'JWT Verification Student' }),
  });
  const loginData3 = await loginRes3.json();
  const jwt3 = loginData3.token;

  const meRes3 = await fetch(`${API_BASE}/api/users/me`, {
    headers: { Authorization: `Bearer ${jwt3}` },
  });
  if (meRes3.status === 200) {
    record('JWT_LOGOUT', 'Fresh Login Post-Logout', 'PASS', 'New session JWT3 works immediately (HTTP 200)');
  } else {
    record('JWT_LOGOUT', 'Fresh Login Post-Logout', 'FAIL', `New session failed (HTTP ${meRes3.status})`);
  }

  // 1.8 Verify old tokens remain permanently rejected
  const meRes1Final = await fetch(`${API_BASE}/api/users/me`, {
    headers: { Authorization: `Bearer ${jwt1}` },
  });
  if (meRes1Final.status === 401) {
    record('JWT_LOGOUT', 'Permanent Revocation of Old Tokens', 'PASS', 'Stolen/old JWT1 remains rejected after re-login (HTTP 401)');
  } else {
    record('JWT_LOGOUT', 'Permanent Revocation of Old Tokens', 'FAIL', `Old token unexpectedly accepted (HTTP ${meRes1Final.status})`);
  }

  // 1.8b Tracking WebSocket Gateway Authentication
  const { io } = require('../node_modules/.pnpm/node_modules/socket.io-client');
  const wsRejectionPromise = new Promise<{ rejected: boolean; message: string }>((resolve) => {
    const socket = io(`${API_BASE}/tracking`, {
      auth: { token: jwt1 },
      transports: ['websocket'],
      reconnection: false,
      timeout: 3000,
    });
    socket.on('error', (err: any) => {
      resolve({ rejected: true, message: err?.message || 'Error received' });
      socket.disconnect();
    });
    socket.on('disconnect', (reason: string) => {
      if (reason === 'io server disconnect') {
        resolve({ rejected: true, message: 'io server disconnect (unauthorized)' });
      }
    });
    setTimeout(() => {
      resolve({ rejected: false, message: 'Timed out waiting for server rejection' });
      socket.disconnect();
    }, 2000);
  });

  const wsResult = await wsRejectionPromise;
  if (wsResult.rejected) {
    record('TRACKING_AUTH', 'Reject Revoked Token on WebSocket', 'PASS', `Tracking gateway rejected revoked JWT1: "${wsResult.message}"`);
  } else {
    record('TRACKING_AUTH', 'Reject Revoked Token on WebSocket', 'FAIL', 'Tracking gateway accepted revoked token');
  }

  const wsValidPromise = new Promise<{ connected: boolean; message: string }>((resolve) => {
    const socket = io(`${API_BASE}/tracking`, {
      auth: { token: jwt3 },
      transports: ['websocket'],
      reconnection: false,
      timeout: 3000,
    });
    socket.on('connect', () => {
      resolve({ connected: true, message: 'Connected successfully' });
      socket.disconnect();
    });
    socket.on('error', (err: any) => {
      resolve({ connected: false, message: err?.message || 'Error' });
      socket.disconnect();
    });
    socket.on('connect_error', (err: any) => {
      resolve({ connected: false, message: err?.message || 'Connect error' });
      socket.disconnect();
    });
    setTimeout(() => {
      resolve({ connected: false, message: 'Connection timed out' });
      socket.disconnect();
    }, 2000);
  });

  const wsValidResult = await wsValidPromise;
  if (wsValidResult.connected) {
    record('TRACKING_AUTH', 'Accept Fresh Token on WebSocket', 'PASS', 'Tracking gateway successfully authenticated fresh JWT3');
  } else {
    record('TRACKING_AUTH', 'Accept Fresh Token on WebSocket', 'FAIL', `Failed to connect with fresh token: "${wsValidResult.message}"`);
  }

  // 1.9 Verify Admin Auth remains unaffected
  console.log('\n--- Admin Authentication Verification ---');
  const adminEmail = 'admin.safety@vitstudent.ac.in';
  const adminLoginRes = await fetch(`${API_BASE}/api/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: adminEmail }),
  });
  const adminLoginData = await adminLoginRes.json();
  if (adminLoginRes.status === 200 && adminLoginData.requiresMfa) {
    record('ADMIN_AUTH', 'Initiate Admin 2FA Login', 'PASS', 'Admin 2FA challenge dispatched (HTTP 200)');
  } else {
    record('ADMIN_AUTH', 'Initiate Admin 2FA Login', 'FAIL', `Failed to initiate admin login (HTTP ${adminLoginRes.status})`);
  }

  // Verify in dev mode the code is accepted
  const adminVerifyRes = await fetch(`${API_BASE}/api/admin/auth/verify-mfa`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: adminEmail, code: '123456' }),
  });
  const adminVerifyData = await adminVerifyRes.json();
  const adminToken = adminVerifyData.token;
  if (adminVerifyRes.status === 200 && adminToken) {
    record('ADMIN_AUTH', 'Verify Admin MFA & Issue Elevated Token', 'PASS', 'Admin session established with elevated role');
  } else {
    record('ADMIN_AUTH', 'Verify Admin MFA & Issue Elevated Token', 'FAIL', `Admin verify failed (HTTP ${adminVerifyRes.status})`);
  }

  const adminOverviewRes = await fetch(`${API_BASE}/api/admin/overview`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  if (adminOverviewRes.status === 200) {
    record('ADMIN_AUTH', 'Access Protected Admin Route', 'PASS', 'GET /api/admin/overview succeeded with admin JWT (HTTP 200)');
  } else {
    record('ADMIN_AUTH', 'Access Protected Admin Route', 'FAIL', `Admin overview returned HTTP ${adminOverviewRes.status}`);
  }

  // ===========================================================================
  // 2. PUSH ENDPOINT VALIDATION MATRIX
  // ===========================================================================
  console.log('\n--- 2. Push Endpoint Validation Matrix ---');
  const testPushPayload = async (endpoint: string) => {
    const res = await fetch(`${API_BASE}/api/notifications/subscribe-push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt3}`,
      },
      body: JSON.stringify({
        endpoint,
        keys: { p256dh: 'mock-p256dh-key', auth: 'mock-auth-secret' },
      }),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  const pushTestCases = [
    // Legitimate browser vendor push services (Must PASS)
    { type: 'VALID_FCM', url: 'https://fcm.googleapis.com/fcm/send/valid-token-123', shouldPass: true },
    { type: 'VALID_MOZILLA', url: 'https://updates.push.services.mozilla.com/wpush/v2/valid-moz', shouldPass: true },
    { type: 'VALID_APPLE', url: 'https://web.push.apple.com/QN495817293847-valid', shouldPass: true },
    { type: 'VALID_WINDOWS', url: 'https://db5p.notify.windows.com/w/?token=valid-msft', shouldPass: true },

    // Malicious & SSRF Vectors (Must REJECT with 400)
    { type: 'HTTP_PROTOCOL', url: 'http://fcm.googleapis.com/fcm/send/insecure', shouldPass: false },
    { type: 'LOCALHOST', url: 'http://localhost:3000/callback', shouldPass: false },
    { type: 'LOCALHOST_HTTPS', url: 'https://localhost:3000/callback', shouldPass: false },
    { type: 'PRIVATE_IPV4_192', url: 'https://192.168.1.1/push', shouldPass: false },
    { type: 'PRIVATE_IPV4_10', url: 'https://10.0.0.1/push', shouldPass: false },
    { type: 'LOOPBACK_IPV4', url: 'https://127.0.0.1:8080/push', shouldPass: false },
    { type: 'IPV6_LITERAL', url: 'https://[::1]:8080/push', shouldPass: false },
    { type: 'CLOUD_METADATA_HTTP', url: 'http://169.254.169.254/latest/meta-data', shouldPass: false },
    { type: 'CLOUD_METADATA_HTTPS', url: 'https://169.254.169.254/latest/meta-data', shouldPass: false },
    { type: 'LOOKALIKE_EVIL_FCM', url: 'https://evil-fcm.googleapis.com/push', shouldPass: false },
    { type: 'LOOKALIKE_SUBDOMAIN_EVIL', url: 'https://fcm.googleapis.com.evil.com/push', shouldPass: false },
    { type: 'LOOKALIKE_NOT_FCM', url: 'https://notfcm.googleapis.com/push', shouldPass: false },
    { type: 'URL_CREDENTIALS', url: 'https://admin:secret@fcm.googleapis.com/send', shouldPass: false },
    { type: 'UNEXPECTED_PORT_8443', url: 'https://fcm.googleapis.com:8443/send', shouldPass: false },
    { type: 'UNEXPECTED_PORT_22', url: 'https://fcm.googleapis.com:22/send', shouldPass: false },
    { type: 'ARBITRARY_DOMAIN', url: 'https://attacker.example.com/webhook', shouldPass: false },
  ];

  for (const tc of pushTestCases) {
    const res = await testPushPayload(tc.url);
    if (tc.shouldPass) {
      if (res.status === 200 && res.body.success === true) {
        record('PUSH_SSRF', `Allow ${tc.type}`, 'PASS', `Accepted: ${tc.url}`);
      } else {
        record('PUSH_SSRF', `Allow ${tc.type}`, 'FAIL', `Rejected valid endpoint (HTTP ${res.status}): ${JSON.stringify(res.body)}`);
      }
    } else {
      if (res.status === 400) {
        record('PUSH_SSRF', `Block ${tc.type}`, 'PASS', `Rejected with HTTP 400: "${res.body.message}"`);
      } else {
        record('PUSH_SSRF', `Block ${tc.type}`, 'FAIL', `Expected HTTP 400 rejection, got HTTP ${res.status}`);
      }
    }
  }

  // ===========================================================================
  // 3. CRYPTOGRAPHIC SECRET HANDLING
  // ===========================================================================
  console.log('\n--- 3. Cryptographic Secret Handling ---');

  // Test environment validator rejects missing secret in production
  try {
    validateEnv({
      NODE_ENV: 'production',
      PORT: 3000,
      DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5433/vit_carpool_prod?schema=public',
      CORS_ORIGIN: 'https://vitcarpool.app',
      LOCATION_PROVIDER: 'mapbox',
      MAPBOX_ACCESS_TOKEN: 'pk.mock_token_for_validation',
      JWT_PRIVATE_KEY: 'mock_key',
      JWT_PUBLIC_KEY: 'mock_key',
      OTP_HMAC_SECRET: '', // Missing
    });
    record('CRYPTO_SECRETS', 'Production Env Fails on Missing Secret', 'FAIL', 'Expected validateEnv to throw');
  } catch (err: any) {
    record('CRYPTO_SECRETS', 'Production Env Fails on Missing Secret', 'PASS', 'validateEnv throws on missing OTP_HMAC_SECRET');
  }

  // Test BoardingOtpService rejects missing secret in non-test mode
  try {
    const mockEmptyConfig = {
      get: (key: string) => (key === 'NODE_ENV' ? 'development' : ''),
    } as unknown as ConfigService;
    new BoardingOtpService(mockEmptyConfig);
    record('CRYPTO_SECRETS', 'BoardingOtpService Fails on Missing Secret', 'FAIL', 'Expected constructor to throw');
  } catch (err: any) {
    record('CRYPTO_SECRETS', 'BoardingOtpService Fails on Missing Secret', 'PASS', 'BoardingOtpService throws [SecurityError]');
  }

  // Test AdminAuthService rejects missing secret in non-test mode
  try {
    const mockEmptyConfig = {
      get: (key: string) => (key === 'NODE_ENV' ? 'development' : ''),
    } as unknown as ConfigService;
    new AdminAuthService(prisma as any, null as any, null as any, null as any, mockEmptyConfig);
    record('CRYPTO_SECRETS', 'AdminAuthService Fails on Missing Secret', 'FAIL', 'Expected constructor to throw');
  } catch (err: any) {
    record('CRYPTO_SECRETS', 'AdminAuthService Fails on Missing Secret', 'PASS', 'AdminAuthService throws [SecurityError]');
  }

  // Test Boarding OTP generation & verification with valid secret
  const validConfig = {
    get: (key: string) => {
      if (key === 'OTP_HMAC_SECRET') return 'super-secure-production-secret-min-32-chars';
      if (key === 'NODE_ENV') return 'development';
      return '';
    },
  } as unknown as ConfigService;
  const boardingOtpSvc = new BoardingOtpService(validConfig);
  const dummyBookingId = crypto.randomUUID();
  const generated = boardingOtpSvc.generateBoardingOtp(dummyBookingId);
  const mockBooking = {
    id: dummyBookingId,
    boardingOtpHash: generated.hash,
    boardingOtpSalt: generated.salt,
    boardingOtpExpiresAt: generated.expiresAt,
    boardingStatus: 'NOT_BOARDED',
    boardingOtpFailedAttempts: 0,
    boardingOtpLockoutUntil: null,
    boardingOtpConsumedAt: null,
  } as any;
  const verifyResult = boardingOtpSvc.verifyOtp(mockBooking, generated.rawOtp);
  if (verifyResult.valid) {
    record('CRYPTO_SECRETS', 'Boarding OTP Cycle with Secret', 'PASS', `Generated 6-digit OTP (${generated.rawOtp}) verified successfully via HMAC-SHA256`);
  } else {
    record('CRYPTO_SECRETS', 'Boarding OTP Cycle with Secret', 'FAIL', 'Verification failed with configured secret');
  }

  // ===========================================================================
  // 4. ADMIN MFA LOCKOUT & EXPIRY
  // ===========================================================================
  console.log('\n--- 4. Admin MFA Lockout & Expiry ---');
  const tempAdminEmail = `temp.admin.${Date.now()}@vit.ac.in`;
  await prisma.user.create({
    data: {
      email: tempAdminEmail,
      authUserId: crypto.randomUUID(),
      fullName: 'Temp Admin Auditor',
      role: UserRole.ADMIN,
      audience: Audience.FACULTY,
      verificationStatus: VerificationStatus.VERIFIED,
      verificationMethod: VerificationMethod.MANUAL_ID_REVIEW,
      verifiedAt: new Date(),
      adminMfaEnabled: true,
    },
  });

  // Request MFA challenge
  await fetch(`${API_BASE}/api/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: tempAdminEmail }),
  });

  // Exhaust attempts
  let lockoutObserved = false;
  for (let i = 1; i <= 6; i++) {
    const res = await fetch(`${API_BASE}/api/admin/auth/verify-mfa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: tempAdminEmail, code: '000000' }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 400 && /Too many failed MFA verification attempts/i.test(body.message)) {
      lockoutObserved = true;
      break;
    }
  }
  if (lockoutObserved) {
    record('ADMIN_MFA', 'MFA Failed-Attempt Lockout', 'PASS', 'Enforced lockout after exceeding maximum failed attempts');
  } else {
    record('ADMIN_MFA', 'MFA Failed-Attempt Lockout', 'FAIL', 'Lockout was not enforced');
  }

  // ===========================================================================
  // 5. HTTP SECURITY HEADERS & SWAGGER ISOLATION
  // ===========================================================================
  console.log('\n--- 5. HTTP Security Headers & Swagger ---');
  const healthRes = await fetch(`${API_BASE}/health`);
  const headers = healthRes.headers;

  const hasNoPoweredBy = !headers.has('x-powered-by');
  const hasNosniff = headers.get('x-content-type-options') === 'nosniff';
  const hasSameOrigin = headers.get('x-frame-options') === 'SAMEORIGIN';
  const hasNoOpen = headers.get('x-download-options') === 'noopen';

  if (hasNoPoweredBy && hasNosniff && hasSameOrigin && hasNoOpen) {
    record('HTTP_SECURITY', 'Helmet Headers Present & X-Powered-By Suppressed', 'PASS',
      `nosniff=${hasNosniff}, SAMEORIGIN=${hasSameOrigin}, noopen=${hasNoOpen}, X-Powered-By absent=${hasNoPoweredBy}`);
  } else {
    record('HTTP_SECURITY', 'Helmet Headers Present & X-Powered-By Suppressed', 'FAIL',
      `Headers: ${JSON.stringify(Object.fromEntries(headers.entries()))}`);
  }

  // Swagger development check
  const swaggerDevRes = await fetch(`${API_BASE}/api/docs/`);
  if (swaggerDevRes.status === 200 || swaggerDevRes.status === 301 || swaggerDevRes.status === 302) {
    record('SWAGGER_SECURITY', 'Swagger Accessible in Development', 'PASS', `Swagger mounted in development (HTTP ${swaggerDevRes.status})`);
  } else {
    record('SWAGGER_SECURITY', 'Swagger Accessible in Development', 'FAIL', `Expected HTTP 200/301, got ${swaggerDevRes.status}`);
  }

  // ===========================================================================
  // 6. DATABASE MIGRATION VERIFICATION
  // ===========================================================================
  console.log('\n--- 6. Database Migration History ---');
  const migrations: any[] = await prisma.$queryRaw`
    SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY started_at ASC;
  `;
  const latestMigration = migrations[migrations.length - 1];
  const hasNewMigration = migrations.some((m) => m.migration_name.includes('add_user_invalidated_before'));

  if (hasNewMigration && latestMigration.finished_at && !latestMigration.rolled_back_at) {
    record('DATABASE', 'Prisma Migration add_user_invalidated_before Applied', 'PASS',
      `Applied successfully (${migrations.length} total migrations). Latest: ${latestMigration.migration_name}`);
  } else {
    record('DATABASE', 'Prisma Migration add_user_invalidated_before Applied', 'FAIL',
      `Migration not recorded as finished in _prisma_migrations`);
  }

  // Verify column exists on users table
  const columns: any[] = await prisma.$queryRaw`
    SELECT column_name, data_type FROM information_schema.columns 
    WHERE table_name = 'users' AND column_name = 'invalidated_before';
  `;
  if (columns.length === 1 && columns[0].column_name === 'invalidated_before') {
    record('DATABASE', 'users.invalidated_before Column Integrity', 'PASS',
      `Column confirmed in PostgreSQL (type: ${columns[0].data_type})`);
  } else {
    record('DATABASE', 'users.invalidated_before Column Integrity', 'FAIL', 'Column not found in PostgreSQL users table');
  }

  // ===========================================================================
  // SUMMARY
  // ===========================================================================
  console.log('\n================================================================');
  console.log('📊 VERIFICATION SUMMARY');
  console.log('================================================================');
  const passed = results.filter((r) => r.status === 'PASS').length;
  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(`Total Checks Executed: ${results.length}`);
  console.log(`Passed:                ${passed}`);
  console.log(`Failed:                ${failed}`);
  console.log('================================================================\n');

  await prisma.$disconnect();
  if (failed > 0) process.exit(1);
}

run().catch(async (e) => {
  console.error('Fatal Verification Error:', e);
  await prisma.$disconnect();
  process.exit(1);
});
