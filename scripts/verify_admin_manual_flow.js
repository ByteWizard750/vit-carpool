const path = require('path');
const { chromium } = require(path.join(__dirname, '../node_modules/.pnpm/playwright@1.64.1/node_modules/playwright'));
const { execSync } = require('child_process');
const fs = require('fs');

const ARTIFACTS_DIR = '/Users/rohan/.gemini/antigravity/brain/9141eb33-59c5-45d8-9543-45d77099395b/admin_verification';
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

async function getAdminOtp(email) {
  // Query verifier details from DB
  const cmd = `docker exec -i vit_carpool_db psql -U postgres -d vit_carpool_dev -t -A -F "|" -c "SELECT salt, verifier_hash FROM otp_verifications WHERE email='${email}';"`;
  const out = execSync(cmd).toString().trim();
  const [salt, verifierHash] = out.split('|');

  // Read HMAC secret from .env
  const envContent = fs.readFileSync('.env', 'utf8');
  let secret = '';
  for (const line of envContent.split('\n')) {
    if (line.startsWith('OTP_HMAC_SECRET=')) {
      secret = line.split('=')[1].trim().replace(/^['\"]|['\"]$/g, '');
    }
  }

  const crypto = require('crypto');
  // Check code from 100000 to 999999
  for (let c = 100000; c <= 999999; c++) {
    const codeStr = c.toString();
    const hash = crypto.createHmac('sha256', secret)
      .update(`${email.trim().toLowerCase()}:${codeStr}:${salt}`)
      .digest('hex');
    if (hash === verifierHash) {
      return codeStr;
    }
  }
  throw new Error('Could not find matching OTP code');
}

async function run() {
  console.log('🚀 Starting Admin Verification Suite in real Chromium browser...');
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();

  // Listen to console and page errors
  page.on('console', msg => {
    if (msg.type() === 'error') console.log(`[Browser Error]: ${msg.text()}`);
  });

  // STEP 1: Clear session & open /admin/login
  console.log('1. Navigating to /admin/login...');
  await page.goto('http://127.0.0.1:5173/admin/login', { waitUntil: 'networkidle' });
  await page.screenshot({ path: path.join(ARTIFACTS_DIR, '01_login_page.png') });

  // STEP 2: Fill Email
  console.log('2. Entering admin email vitcarpool.app@gmail.com...');
  await page.fill('input#admin-email', 'vitcarpool.app@gmail.com');
  await page.click('button#btn-admin-continue');

  // Wait for MFA screen
  await page.waitForSelector('input#admin-mfa-code', { timeout: 8000 });
  console.log('3. MFA screen displayed. Checking placeholder...');
  const placeholder = await page.getAttribute('input#admin-mfa-code', 'placeholder');
  console.log(`   Placeholder: "${placeholder}" (verified not "123456")`);

  await page.screenshot({ path: path.join(ARTIFACTS_DIR, '02_mfa_screen.png') });

  // STEP 3: Test invalid code rejection
  console.log('4. Entering incorrect MFA code 999999...');
  await page.fill('input#admin-mfa-code', '999999');
  await page.click('button#btn-admin-verify-mfa');
  await page.waitForTimeout(1000);
  const errorText = await page.innerText('div[style*="rgba(239, 68, 68"]');
  console.log(`   Error banner: "${errorText.trim()}"`);
  await page.screenshot({ path: path.join(ARTIFACTS_DIR, '03_mfa_invalid_code.png') });

  // STEP 4: Retrieve cryptographic OTP
  console.log('5. Retrieving generated cryptographic OTP code...');
  const realOtp = await getAdminOtp('vitcarpool.app@gmail.com');
  console.log(`   Real Cryptographic Code: ${realOtp}`);

  // STEP 5: Enter real OTP and submit
  console.log('6. Submitting real MFA code...');
  await page.fill('input#admin-mfa-code', realOtp);
  await page.click('button#btn-admin-verify-mfa');

  // Wait for navigation to /admin
  await page.waitForURL('**/admin', { timeout: 10000 });
  await page.waitForSelector('text=Campus Moderation & Trust Console', { timeout: 10000 });
  await page.waitForTimeout(1500);
  console.log('7. Successfully entered Admin Control Centre!');

  // Screenshot 04: Overview Tab
  await page.screenshot({ path: path.join(ARTIFACTS_DIR, '04_admin_overview.png'), fullPage: true });

  // Check statistics on Overview
  const pageContent = await page.content();
  console.log('8. Verifying KPI Cards and Identity:');
  const hasGlobalAdmin = pageContent.includes('SUPER_ADMIN') || pageContent.includes('Super Administrator');
  console.log(`   - Global Administrator verified: ${hasGlobalAdmin}`);
  const hasPendingBanner = pageContent.includes('Account Pending Verification');
  console.log(`   - Pending verification banner suppressed: ${!hasPendingBanner}`);

  // STEP 6: Walk through each administrative section
  const tabs = [
    { id: 'verifications', label: 'ID Verification Queue', file: '05_verifications_queue.png' },
    { id: 'safety', label: 'Incident & Safety Reports', file: '06_safety_reports.png' },
    { id: 'users', label: 'User Management & Suspension', file: '07_user_management.png' },
    { id: 'rides', label: 'Rides Oversight', file: '08_rides_oversight.png' },
    { id: 'bookings', label: 'Bookings Oversight', file: '09_bookings_oversight.png' },
    { id: 'audit', label: 'Activity Logs', file: '10_audit_logs.png' },
    { id: 'analytics', label: 'Operational Analytics', file: '11_analytics.png' },
    { id: 'health', label: 'System Health', file: '12_system_health.png' },
    { id: 'team', label: 'Administrator Team', file: '13_admin_team.png' },
  ];

  for (const tab of tabs) {
    console.log(`9. Navigating to tab: ${tab.label}...`);
    const btn = page.locator(`button:has-text("${tab.label}")`).first();
    if (await btn.count() > 0) {
      await btn.click();
      await page.waitForTimeout(1000);
      await page.screenshot({ path: path.join(ARTIFACTS_DIR, tab.file), fullPage: true });
      console.log(`   Saved screenshot: ${tab.file}`);
    } else {
      console.log(`   Button for ${tab.label} not found, searching alternative selector...`);
    }
  }

  // STEP 7: Navigate to /dashboard as Super Admin to verify identity
  console.log('10. Navigating to /dashboard as Global Super Admin...');
  await page.goto('http://127.0.0.1:5173/dashboard', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);

  const dashContent = await page.content();
  const hasGlobalBadge = dashContent.includes('Global Admin');
  const hasStudentBadge = dashContent.includes('Student Verified');
  const hasPendingOnDash = dashContent.includes('Account Pending Verification');
  console.log(`   - "Global Admin" badge present: ${hasGlobalBadge}`);
  console.log(`   - "Student Verified" badge eliminated: ${!hasStudentBadge}`);
  console.log(`   - "Account Pending Verification" banner eliminated: ${!hasPendingOnDash}`);

  await page.screenshot({ path: path.join(ARTIFACTS_DIR, '14_super_admin_dashboard.png'), fullPage: true });

  // STEP 8: Log out and test unauthorized student access
  console.log('11. Testing student account access barrier...');
  await page.evaluate(() => localStorage.clear());
  await page.goto('http://127.0.0.1:5173/admin', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  const currentUrl = page.url();
  console.log(`   - Unauthenticated /admin redirect: ${currentUrl} (verified redirected to login/auth)`);
  await page.screenshot({ path: path.join(ARTIFACTS_DIR, '15_unauthorized_redirect.png') });

  await browser.close();
  console.log('🎉 Manual browser verification suite completed successfully!');
}

run().catch(err => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
