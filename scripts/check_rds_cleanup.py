import sys
import os
import json
import base64

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ec2_runner import run_ec2_cmd

check_script = r"""
const { PrismaClient } = require('/app/packages/db');
const prisma = new PrismaClient();

async function run() {
  console.log('=== RDS RESIDUAL TEST DATA RECONCILIATION ===');
  
  const testUsers = await prisma.user.findMany({
    where: {
      OR: [
        { email: { contains: 'stage4c' } },
        { email: { contains: 'test' } },
        { email: { contains: 'driver' } },
        { email: { contains: 'rider' } }
      ]
    }
  });
  console.log('Residual test users count:', testUsers.length);
  for (const u of testUsers) {
    console.log(' - User:', u.email, u.role);
  }
  
  const totalUsers = await prisma.user.count();
  const totalVehicles = await prisma.vehicle.count();
  const totalRides = await prisma.ride.count();
  const totalBookings = await prisma.booking.count();
  const totalConversations = await prisma.conversation.count();
  const totalMessages = await prisma.message.count();
  
  console.log('TABLE_COUNTS: users=' + totalUsers + ' vehicles=' + totalVehicles + ' rides=' + totalRides + ' bookings=' + totalBookings + ' conversations=' + totalConversations + ' messages=' + totalMessages);

  await prisma.$disconnect();
}

run().catch(e => { console.error('AUDIT ERROR:', e); process.exit(1); });
"""

b64 = base64.b64encode(check_script.strip().encode('utf-8')).decode('ascii')
cmd = f'echo {b64} | base64 -d | docker exec -i vit_carpool_api node'
res = run_ec2_cmd([cmd])
print('STATUS:', res['Status'])
print('STDOUT:\n', res['Stdout'])
if res.get('Stderr'):
    print('STDERR:\n', res['Stderr'])

