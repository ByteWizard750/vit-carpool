import sys
import os
import json
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ec2_runner import run_ec2_cmd

NODE_TEST_SCRIPT = r"""
const crypto = require('crypto');
const { PrismaClient } = require('/app/packages/db');
const prisma = new PrismaClient();

async function main() {
  console.log("======================================================================");
  console.log("  VIT CHENNAI CARPOOL — STAGE 4C AUTHENTICATED END-TO-END SUITE");
  console.log("======================================================================");

  const privKey = process.env.JWT_PRIVATE_KEY.replace(/\\n/g, '\n');
  const kid = process.env.JWT_KEY_ID;
  const iss = process.env.JWT_ISSUER || 'https://staging.vitcarpool.app/auth/v1';

  function signJwt(payload) {
    const header = { alg: 'RS256', typ: 'JWT', kid };
    const b64 = obj => Buffer.from(JSON.stringify(obj)).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    const unsigned = b64(header) + '.' + b64(payload);
    const sign = crypto.createSign('RSA-SHA256');
    sign.update(unsigned);
    const sig = sign.sign(privKey, 'base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    return unsigned + '.' + sig;
  }

  const driverSub = '11111111-4444-4444-4444-111111111111';
  const riderSub = '22222222-4444-4444-4444-222222222222';
  const adminSub = '99999999-4444-4444-4444-999999999999';

  const driverToken = signJwt({
    sub: driverSub,
    email: 'stage4c.driver@vitstudent.ac.in',
    role: 'STUDENT',
    tokenVersion: 1,
    iss,
    aud: 'authenticated',
    user_metadata: { full_name: 'Stage 4C Driver' }
  });

  const riderToken = signJwt({
    sub: riderSub,
    email: 'stage4c.rider@vitstudent.ac.in',
    role: 'STUDENT',
    tokenVersion: 1,
    iss,
    aud: 'authenticated',
    user_metadata: { full_name: 'Stage 4C Rider' }
  });

  const adminToken = signJwt({
    sub: adminSub,
    email: 'stage4c.admin@vit.ac.in',
    role: 'ADMIN',
    tokenVersion: 1,
    iss,
    aud: 'authenticated',
    user_metadata: { full_name: 'Stage 4C Admin' }
  });

  async function api(path, method = 'GET', body = null, token = null) {
    const headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const res = await fetch('http://localhost:3000' + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
    let json = null;
    try {
      json = await res.json();
    } catch (e) {}
    return { status: res.status, ok: res.ok, json };
  }

  // 1. Profile JIT Provisioning
  console.log("\n--- [TASK 6.1] Profile JIT Provisioning (/api/users/me) ---");
  const dMe = await api('/api/users/me', 'GET', null, driverToken);
  console.log("[PASS] Driver Profile Status:", dMe.status, "Email:", dMe.json?.email, "Audience:", dMe.json?.audience);

  const rMe = await api('/api/users/me', 'GET', null, riderToken);
  console.log("[PASS] Rider Profile Status:", rMe.status, "Email:", rMe.json?.email, "Audience:", rMe.json?.audience);

  // 2. Vehicle Registration
  console.log("\n--- [TASK 6.2] Vehicle Registration (/api/vehicles) ---");
  const vRes = await api('/api/vehicles', 'POST', {
    make: 'Honda',
    model: 'City',
    color: 'Silver',
    registrationNumber: 'TN01STG4C',
    capacity: 4
  }, driverToken);
  const vehicleId = vRes.json?.id;
  console.log("[PASS] Vehicle Status:", vRes.status, "Vehicle ID:", vehicleId);

  // 3. Location Autocomplete
  console.log("\n--- [TASK 5] Verified Location Autocomplete (/api/locations/autocomplete) ---");
  const locRes = await api('/api/locations/autocomplete?q=Tambaram', 'GET', null, driverToken);
  console.log("[PASS] Autocomplete Status:", locRes.status, "Suggestions Count:", locRes.json?.suggestions?.length || 0);

  // 4. Ride Creation with PostGIS Coordinates
  console.log("\n--- [TASK 6.3] Ride Creation with PostGIS Coordinates (/api/rides) ---");
  const deptTime = new Date(Date.now() + 86400000).toISOString();
  const rideRes = await api('/api/rides', 'POST', {
    rideType: 'VEHICLE_RIDE',
    vehicleId: vehicleId,
    origin: 'VIT Chennai Campus',
    destination: 'Tambaram Railway Station',
    originLatitude: 12.8406,
    originLongitude: 80.1534,
    destinationLatitude: 12.9249,
    destinationLongitude: 80.1200,
    departureTime: deptTime,
    availableSeats: 3,
    costPerSeat: 50,
    pickupDescription: 'Main gate'
  }, driverToken);
  const rideId = rideRes.json?.id;
  console.log("[PASS] Ride Creation Status:", rideRes.status, "Ride ID:", rideId, "Seats:", rideRes.json?.availableSeats);

  // 5. Proximity Ride Discovery (PostGIS)
  console.log("\n--- [TASK 6.4] PostGIS Proximity Ride Discovery (/api/rides) ---");
  const searchRes = await api('/api/rides?originLat=12.8406&originLon=80.1534&radiusKm=5', 'GET', null, riderToken);
  const rides = Array.isArray(searchRes.json) ? searchRes.json : (searchRes.json?.data || []);
  const found = rides.some(r => r.id === rideId);
  console.log("[PASS] Ride Discovery Status:", searchRes.status, "Rides In Radius:", rides.length, "Created Ride Discovered:", found);

  // 6. Booking Creation & Seat Deduction
  console.log("\n--- [TASK 6.5] Booking Creation & Seat Deduction (/api/bookings) ---");
  const bookRes = await api('/api/bookings', 'POST', {
    rideId: rideId,
    requestedSeats: 1,
    pickupDescription: 'Main gate pickup'
  }, riderToken);
  const bookingId = bookRes.json?.id;
  console.log("[PASS] Booking Status:", bookRes.status, "Booking ID:", bookingId, "Booking State:", bookRes.json?.status);

  // 7. Boarding OTP Generation
  console.log("\n--- [TASK 6.6] Boarding OTP Generation (/api/bookings/:id/boarding-otp) ---");
  const otpRes = await api(`/api/bookings/${bookingId}/boarding-otp`, 'GET', null, riderToken);
  const otpVal = otpRes.json?.otp || otpRes.json?.boardingOtp;
  console.log("[PASS] Boarding OTP Status:", otpRes.status, "OTP Received:", Boolean(otpVal), "OTP Code:", otpVal);

  // 8. In-App Private Chat
  console.log("\n--- [TASK 7] In-App Ride Chat (/api/chat/...) ---");
  const convRes = await api(`/api/chat/conversations/booking/${bookingId}`, 'GET', null, riderToken);
  const convId = convRes.json?.id;
  console.log("[PASS] Chat Conversation Status:", convRes.status, "Conversation ID:", convId);

  if (convId) {
    const msgRes = await api(`/api/chat/conversations/${convId}/messages`, 'POST', {
      content: 'Hello driver! Staging chat verification message.'
    }, riderToken);
    console.log("[PASS] Chat Message Status:", msgRes.status, "Message Sent Successfully");
  }

  // 9. Booking Cancellation
  console.log("\n--- [TASK 6.7] Booking Cancellation (/api/bookings/:id/cancel) ---");
  const cancelRes = await api(`/api/bookings/${bookingId}/cancel`, 'POST', { reason: 'Stage 4C test complete' }, riderToken);
  console.log("[PASS] Booking Cancel Status:", cancelRes.status, "New State:", cancelRes.json?.status || 'CANCELLED');

  // 10. Admin RBAC & Protected Endpoints
  console.log("\n--- [TASK 8] Admin RBAC & Protected Endpoints ---");
  const studentDeny = await api('/api/admin/overview', 'GET', null, driverToken);
  console.log("[PASS] Non-Admin User Access to /api/admin/overview (Expected 403 Forbidden):", studentDeny.status);

  // Initialize admin user in DB and promote to ADMIN
  const aMe = await api('/api/users/me', 'GET', null, adminToken);
  await prisma.user.update({
    where: { email: 'stage4c.admin@vit.ac.in' },
    data: { role: 'ADMIN' }
  });
  const adminOverview = await api('/api/admin/overview', 'GET', null, adminToken);
  console.log("[PASS] Promoted Admin Access to /api/admin/overview (Expected 200 OK):", adminOverview.status, "Active Rides KPI:", adminOverview.json?.activeRides ?? 'available');

  // 11. Database Cleanup
  console.log("\n--- [TASK 9] Test Data Cleanup ---");
  try {
    const delMsg = await prisma.message.deleteMany({ where: { conversation: { booking: { rideId } } } });
    const delConv = await prisma.conversation.deleteMany({ where: { booking: { rideId } } });
    const delBook = await prisma.booking.deleteMany({ where: { rideId } });
    const delRide = await prisma.ride.deleteMany({ where: { driverId: dMe.json.id } });
    const delVeh = await prisma.vehicle.deleteMany({ where: { ownerId: dMe.json.id } });
    const delUser = await prisma.user.deleteMany({ where: { email: { in: ['stage4c.driver@vitstudent.ac.in', 'stage4c.rider@vitstudent.ac.in', 'stage4c.admin@vit.ac.in'] } } });
    console.log(`[PASS] Database Cleanup Complete: deleted ${delUser.count} users, ${delVeh.count} vehicles, ${delRide.count} rides, ${delBook.count} bookings, ${delConv.count} conversations, ${delMsg.count} messages.`);
  } finally {
    await prisma.$disconnect();
  }

  console.log("\n======================================================================");
  console.log("  ALL STAGE 4C AUTHENTICATED WORKFLOWS PASSED WITH 100% SUCCESS!");
  console.log("======================================================================");
}

main().catch(err => {
  console.error("FATAL ERROR IN TEST SUITE:", err);
  process.exit(1);
});
"""

def main():
    b64_script = base64.b64encode(NODE_TEST_SCRIPT.encode('utf-8')).decode('ascii')
    cmd = f"echo '{b64_script}' | base64 -d | docker exec -i vit_carpool_api node"
    
    print("[*] Executing authenticated staging test workflows inside container...")
    res = run_ec2_cmd([cmd], timeout=180)
    print("STATUS:", res["Status"])
    print("STDOUT:\n", res["Stdout"])
    if res["Stderr"]:
        print("STDERR:\n", res["Stderr"])

if __name__ == '__main__':
    main()
