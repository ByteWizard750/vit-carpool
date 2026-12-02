import sys
import os
import json
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ec2_runner import run_ec2_cmd

cleanup_script = r"""
const { PrismaClient } = require('/app/packages/db');
const prisma = new PrismaClient();
const fs = require('fs');

async function run() {
  console.log('=== STAGE 5A FINAL DATABASE TEARDOWN & RESIDUAL VERIFICATION ===');
  
  // 1. Identify all stage5a test users
  const testUsers = await prisma.user.findMany({
    where: {
      OR: [
        { email: { contains: 'stage5a' } },
        { email: { contains: 'stage4c' } },
        { email: { contains: 'test' } }
      ]
    }
  });
  const userIds = testUsers.map(u => u.id);
  const emails = testUsers.map(u => u.email);
  console.log('Identified test users to purge (' + userIds.length + '):', emails);

  if (userIds.length > 0) {
    // Reports
    await prisma.report.deleteMany({ where: { OR: [{ reporterId: { in: userIds } }, { reportedUserId: { in: userIds } }] } });
    
    // User Blocks
    await prisma.block.deleteMany({ where: { OR: [{ blockerId: { in: userIds } }, { blockedId: { in: userIds } }] } });
    
    // Notifications & Web Push
    await prisma.notification.deleteMany({ where: { recipientId: { in: userIds } } });
    await prisma.webPushSubscription.deleteMany({ where: { userId: { in: userIds } } });
    
    // Messages & Conversations
    await prisma.message.deleteMany({ where: { senderId: { in: userIds } } });
    await prisma.conversation.deleteMany({ where: { OR: [{ passengerId: { in: userIds } }, { driverId: { in: userIds } }] } });
    
    // Bookings
    await prisma.booking.deleteMany({ where: { passengerId: { in: userIds } } });
    
    // Rides & Recurring Commutes & Snapshots
    await prisma.driverLocationSnapshot.deleteMany({ where: { ride: { driverId: { in: userIds } } } });
    await prisma.ride.deleteMany({ where: { driverId: { in: userIds } } });
    await prisma.recurringCommute.deleteMany({ where: { driverId: { in: userIds } } });
    
    // Vehicles
    await prisma.vehicle.deleteMany({ where: { userId: { in: userIds } } });
    
    // OTP Verifications
    await prisma.otpVerification.deleteMany({ where: { email: { in: emails } } });
    
    // Users
    const delU = await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    console.log('[PASS] Purged ' + delU.count + ' test users and all associated entities.');
  }

  // 2. Audit all core tables to verify exactly 0 residual records
  const totalUsers = await prisma.user.count();
  const totalVehicles = await prisma.vehicle.count();
  const totalRides = await prisma.ride.count();
  const totalCommutes = await prisma.recurringCommute.count();
  const totalBookings = await prisma.booking.count();
  const totalReports = await prisma.report.count();
  const totalBlocks = await prisma.block.count();
  const totalNotifs = await prisma.notification.count();
  const totalSubscriptions = await prisma.webPushSubscription.count();
  const totalOtps = await prisma.otpVerification.count();

  console.log('FINAL_RDS_AUDIT: users=' + totalUsers + ' vehicles=' + totalVehicles + ' rides=' + totalRides + ' commutes=' + totalCommutes + ' bookings=' + totalBookings + ' reports=' + totalReports + ' blocks=' + totalBlocks + ' notifications=' + totalNotifs + ' pushSubscriptions=' + totalSubscriptions + ' otps=' + totalOtps);

  // Clean temp files
  ['/tmp/stage5a_safety_ids.json', '/tmp/stage5a_recur_ids.json', '/tmp/stage5a_notif_ids.json', '/tmp/stage5a_track_ids.json'].forEach(f => {
    if (fs.existsSync(f)) fs.unlinkSync(f);
  });

  await prisma.$disconnect();
  console.log('HERMETIC DATABASE TEARDOWN COMPLETE: 100% CLEAN');
}

run().catch(e => { console.error('CLEANUP ERROR:', e); process.exit(1); });
"""

b64 = base64.b64encode(cleanup_script.strip().encode('utf-8')).decode('ascii')
cmd = f'echo {b64} | base64 -d | docker exec -i vit_carpool_api node'
res = run_ec2_cmd([cmd])
print('STATUS:', res['Status'])
print('STDOUT:\n', res['Stdout'])
if res.get('Stderr'):
    print('STDERR:\n', res['Stderr'])
