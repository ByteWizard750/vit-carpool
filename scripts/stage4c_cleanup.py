import sys
import os
import json
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ec2_runner import run_ec2_cmd

cleanup_script = r"""
const { PrismaClient } = require('/app/packages/db');
const prisma = new PrismaClient();

async function run() {
  console.log('--- FINAL DATABASE TEARDOWN ---');
  try {
    const testEmails = [
      'stage4c.driver@vitstudent.ac.in',
      'stage4c.rider@vitstudent.ac.in',
      'stage4c.admin@vit.ac.in'
    ];
    const users = await prisma.user.findMany({ where: { email: { in: testEmails } } });
    const userIds = users.map(u => u.id);
    console.log('Found test users to clean:', userIds);

    if (userIds.length > 0) {
      const delMsg = await prisma.message.deleteMany({ where: { senderId: { in: userIds } } });
      const delBook = await prisma.booking.deleteMany({ where: { passengerId: { in: userIds } } });
      const delRide = await prisma.ride.deleteMany({ where: { driverId: { in: userIds } } });
      const delVeh = await prisma.vehicle.deleteMany({ where: { userId: { in: userIds } } });
      const delUser = await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      console.log(`[PASS] Cleaned up: ${delUser.count} users, ${delVeh.count} vehicles, ${delRide.count} rides, ${delBook.count} bookings, ${delMsg.count} messages.`);
    } else {
      console.log('[PASS] Database already clean. No test users remaining.');
    }
  } finally {
    await prisma.$disconnect();
  }
  console.log('TEARDOWN COMPLETE');
}

run().catch(e => { console.error('TEARDOWN ERROR:', e); process.exit(1); });
"""

b64 = base64.b64encode(cleanup_script.strip().encode('utf-8')).decode('ascii')
cmd = f'echo {b64} | base64 -d | docker exec -i vit_carpool_api node'
res = run_ec2_cmd([cmd])
print('STATUS:', res['Status'])
print('STDOUT:\n', res['Stdout'])
if res.get('Stderr'):
    print('STDERR:\n', res['Stderr'])

