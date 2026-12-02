const path = require('path');
const fs = require('fs');

if (fs.existsSync(path.resolve(__dirname, '../.env'))) {
  const content = fs.readFileSync(path.resolve(__dirname, '../.env'), 'utf8');
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const [k, ...rest] = trimmed.split('=');
    if (k && !process.env[k]) process.env[k] = rest.join('=');
  }
}

const { PrismaClient, Audience, VerificationStatus, VerificationMethod, UserRole, RideStatus } = require(path.join(__dirname, '../packages/db/dist/index.js'));
const { signTestJwt } = require(path.join(__dirname, '../apps/api/dist/src/modules/auth/jwt-keys.fixture.js'));

const prisma = new PrismaClient();
const API_BASE = 'http://localhost:3000';

async function main() {
  console.log('=================================================================');
  console.log('AUDIT 4: VERIFY KADIGAI -> VIT CHENNAI RIDE DISCOVERY & FILTERS');
  console.log('=================================================================\n');

  // 1. Setup Student Driver and Student Passenger
  const driver = await prisma.user.findFirst({ where: { email: 'arjun.driver@vitstudent.ac.in' } });
  const passenger = await prisma.user.findFirst({ where: { email: 'student.rider@vitstudent.ac.in' } });
  const facultyPassenger = await prisma.user.findFirst({ where: { email: 'faculty@vit.ac.in' } });

  const vehicle = await prisma.vehicle.findFirst({ where: { userId: driver.id } });

  const driverToken = signTestJwt({ sub: driver.authUserId, email: driver.email, role: driver.role });
  const passengerToken = signTestJwt({ sub: passenger.authUserId, email: passenger.email, role: passenger.role });
  const facultyToken = signTestJwt({ sub: facultyPassenger.authUserId, email: facultyPassenger.email, role: facultyPassenger.role });

  console.log(`Driver: ${driver.fullName} (${driver.email})`);
  console.log(`Passenger: ${passenger.fullName} (${passenger.email})`);
  console.log(`Faculty: ${facultyPassenger.fullName} (${facultyPassenger.email})\n`);

  // 2. Driver publishes: Kadigai -> VIT Chennai
  console.log('1. Driver publishes ride: "Kadigai" -> "VIT Chennai Campus"...');
  const departureDate = new Date(Date.now() + 24 * 3600 * 1000); // Tomorrow
  const departureTime = departureDate.toISOString();

  const publishRes = await fetch(`${API_BASE}/api/rides`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${driverToken}`,
    },
    body: JSON.stringify({
      origin: 'Kadigai',
      destination: 'VIT Chennai Campus',
      departureTime,
      availableSeats: 3,
      costPerSeat: 40,
      vehicleId: vehicle.id,
      pickupDescription: 'Near Kadigai Junction Bus Stand',
      dropoffDescription: 'Gate 2 Admin Block',
    }),
  });

  const publishedRide = await publishRes.json();
  console.log('   Published Ride ID:', publishedRide.id);
  console.log('   Coordinates resolved:', {
    originLat: publishedRide.originLatitude,
    originLon: publishedRide.originLongitude,
    destLat: publishedRide.destinationLatitude,
    destLon: publishedRide.destinationLongitude,
  });

  // Also publish an unrelated ride: Tambaram -> Guindy to verify exclusion
  const unrelatedRes = await fetch(`${API_BASE}/api/rides`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${driverToken}`,
    },
    body: JSON.stringify({
      origin: 'Tambaram West Station',
      destination: 'Guindy Metro Station',
      departureTime,
      availableSeats: 2,
      costPerSeat: 75,
      vehicleId: vehicle.id,
    }),
  });
  const unrelatedRide = await unrelatedRes.json();
  console.log('   Unrelated Ride ID (Tambaram -> Guindy):', unrelatedRide.id);

  // 3. Passenger searches using different spelling variations:
  console.log('\n2. Testing spelling variations in Passenger Search:');
  const variations = [
    { origin: 'Kadigai', dest: 'VIT Chennai' },
    { origin: 'kandigai', dest: 'VIT' },
    { origin: 'Kandigai Junction', dest: 'VIT Chennai Campus' },
    { origin: 'Kandikai', dest: 'Melakottaiyur' },
  ];

  for (const v of variations) {
    const params = new URLSearchParams({
      origin: v.origin,
      destination: v.dest,
      departureDate: departureDate.toISOString().split('T')[0],
    });
    const res = await fetch(`${API_BASE}/api/rides?${params.toString()}`, {
      headers: { Authorization: `Bearer ${passengerToken}` },
    });
    const data = await res.json();
    const found = data.rides?.some((r) => r.id === publishedRide.id);
    const excludedUnrelated = !data.rides?.some((r) => r.id === unrelatedRide.id);
    console.log(`   Search "${v.origin}" -> "${v.dest}": status ${res.status}, Ride Found: ${found ? '✅ YES' : '❌ NO'}, Unrelated Excluded: ${excludedUnrelated ? '✅ YES' : '❌ NO'} (Total matching: ${data.total})`);
  }

  // 4. Test Filters
  console.log('\n3. Testing Filters:');

  // A. Seat Filter (minSeats = 4 should exclude 3-seat ride)
  let params = new URLSearchParams({
    origin: 'Kadigai',
    destination: 'VIT Chennai',
    minSeats: '4',
  });
  let res = await fetch(`${API_BASE}/api/rides?${params.toString()}`, {
    headers: { Authorization: `Bearer ${passengerToken}` },
  });
  let data = await res.json();
  let found = data.rides?.some((r) => r.id === publishedRide.id);
  console.log(`   minSeats=4 (ride has 3 seats): Excluded: ${!found ? '✅ YES' : '❌ NO'}`);

  // B. Max Cost Filter (maxCost = 30 should exclude 40 rs ride; maxCost = 50 should include)
  params = new URLSearchParams({
    origin: 'Kadigai',
    destination: 'VIT Chennai',
    maxCost: '30',
  });
  res = await fetch(`${API_BASE}/api/rides?${params.toString()}`, {
    headers: { Authorization: `Bearer ${passengerToken}` },
  });
  data = await res.json();
  found = data.rides?.some((r) => r.id === publishedRide.id);
  console.log(`   maxCost=30 (ride is 40): Excluded: ${!found ? '✅ YES' : '❌ NO'}`);

  params = new URLSearchParams({
    origin: 'Kadigai',
    destination: 'VIT Chennai',
    maxCost: '50',
  });
  res = await fetch(`${API_BASE}/api/rides?${params.toString()}`, {
    headers: { Authorization: `Bearer ${passengerToken}` },
  });
  data = await res.json();
  found = data.rides?.some((r) => r.id === publishedRide.id);
  console.log(`   maxCost=50 (ride is 40): Included: ${found ? '✅ YES' : '❌ NO'}`);

  // C. Date Filter (Wrong date should exclude)
  const pastDateStr = '2026-11-01';
  params = new URLSearchParams({
    origin: 'Kadigai',
    destination: 'VIT Chennai',
    departureDate: pastDateStr,
  });
  res = await fetch(`${API_BASE}/api/rides?${params.toString()}`, {
    headers: { Authorization: `Bearer ${passengerToken}` },
  });
  console.log(`   Past date filter (2026-11-01): Status ${res.status} (Expected 400 Bad Request: ${res.status === 400 ? '✅ YES' : '❌ NO'})`);

  // D. Student vs Faculty Cohort Isolation
  console.log('\n4. Testing Cohort Isolation (Faculty searching for Student ride):');
  params = new URLSearchParams({
    origin: 'Kadigai',
    destination: 'VIT Chennai',
  });
  res = await fetch(`${API_BASE}/api/rides?${params.toString()}`, {
    headers: { Authorization: `Bearer ${facultyToken}` },
  });
  data = await res.json();
  const facultySawStudentRide = data.rides?.some((r) => r.id === publishedRide.id);
  console.log(`   Faculty search saw Student ride: ${facultySawStudentRide ? '🚨 VIOLATION' : '✅ NO (Isolated)'}`);

  // Cleanup created test rides
  await prisma.ride.deleteMany({
    where: { id: { in: [publishedRide.id, unrelatedRide.id] } },
  });
  console.log('\nCleaned up audit test rides.');
  await prisma.$disconnect();
  console.log('✅ Kadigai ride discovery audit completed successfully!');
}

main().catch(err => {
  console.error('Audit failed:', err);
  process.exit(1);
});
