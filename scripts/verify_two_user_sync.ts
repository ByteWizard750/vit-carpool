import { io, Socket } from 'socket.io-client';
import { PrismaClient, Audience, VerificationStatus, VerificationMethod, UserRole } from '@vit-carpool/db';
import { signTestJwt } from '../apps/api/src/modules/auth/jwt-keys.fixture';
import { APP_SOCKET_EVENTS } from '@vit-carpool/contracts';

const prisma = new PrismaClient();
const API_BASE = 'http://localhost:3000';

async function main() {
  console.log('=================================================================');
  console.log('VIT CARPOOL: LIVE TWO-USER REAL-TIME WEBSOCKET SYNCHRONISATION');
  console.log('=================================================================\n');

  // 1. Prepare test users
  const driverEmail = 'live.sync.driver@vitstudent.ac.in';
  const passengerEmail = 'live.sync.passenger@vitstudent.ac.in';
  const driverAuthId = 'd0000000-0000-4000-8000-000000000001';
  const passengerAuthId = 'p0000000-0000-4000-8000-000000000002';

  // Cleanup old test data
  console.log('1. Setting up fresh test records in PostgreSQL...');
  await prisma.message.deleteMany({
    where: { sender: { email: { in: [driverEmail, passengerEmail] } } },
  });
  await prisma.conversation.deleteMany({
    where: {
      OR: [
        { driver: { email: driverEmail } },
        { passenger: { email: passengerEmail } },
      ],
    },
  });
  await prisma.booking.deleteMany({
    where: {
      OR: [
        { passenger: { email: passengerEmail } },
        { ride: { driver: { email: driverEmail } } },
      ],
    },
  });
  await prisma.ride.deleteMany({
    where: { driver: { email: driverEmail } },
  });
  await prisma.vehicle.deleteMany({
    where: { user: { email: driverEmail } },
  });
  await prisma.user.deleteMany({
    where: { email: { in: [driverEmail, passengerEmail] } },
  });

  // Seed Driver
  const driverUser = await prisma.user.create({
    data: {
      authUserId: driverAuthId,
      email: driverEmail,
      fullName: 'Live Sync Driver',
      phoneNumber: '+919988776655',
      audience: Audience.STUDENT,
      verificationStatus: VerificationStatus.VERIFIED,
      verificationMethod: VerificationMethod.EMAIL_OTP,
      verifiedAt: new Date(),
      role: UserRole.USER,
    },
  });

  // Seed Driver's Vehicle
  const vehicle = await prisma.vehicle.create({
    data: {
      userId: driverUser.id,
      make: 'Hyundai',
      model: 'i20',
      color: 'Polar White',
      registrationNumber: 'TN01SYNC01',
      capacity: 5, // 4 passenger seats max
    },
  });

  // Seed Passenger
  const passengerUser = await prisma.user.create({
    data: {
      authUserId: passengerAuthId,
      email: passengerEmail,
      fullName: 'Live Sync Passenger',
      phoneNumber: '+919988776644',
      audience: Audience.STUDENT,
      verificationStatus: VerificationStatus.VERIFIED,
      verificationMethod: VerificationMethod.EMAIL_OTP,
      verifiedAt: new Date(),
      role: UserRole.USER,
    },
  });

  const driverToken = signTestJwt({ sub: driverAuthId, email: driverEmail });
  const passengerToken = signTestJwt({ sub: passengerAuthId, email: passengerEmail });

  console.log(`✓ Seeded Driver: ${driverUser.fullName} (${driverUser.id})`);
  console.log(`✓ Seeded Passenger: ${passengerUser.fullName} (${passengerUser.id})\n`);

  // 2. Connect two live WebSockets to /events namespace
  console.log('2. Establishing simultaneous WebSocket connections to /events...');

  const driverSocket: Socket = io(`${API_BASE}/events`, {
    path: '/socket.io',
    auth: { token: driverToken },
    transports: ['websocket'],
  });

  const passengerSocket: Socket = io(`${API_BASE}/events`, {
    path: '/socket.io',
    auth: { token: passengerToken },
    transports: ['websocket'],
  });

  await Promise.all([
    new Promise<void>((resolve, reject) => {
      driverSocket.on('connect', () => {
        console.log('✓ Driver WebSocket connected successfully to /events');
        resolve();
      });
      driverSocket.on('connect_error', (err) => reject(new Error(`Driver socket error: ${err.message}`)));
    }),
    new Promise<void>((resolve, reject) => {
      passengerSocket.on('connect', () => {
        console.log('✓ Passenger WebSocket connected successfully to /events');
        resolve();
      });
      passengerSocket.on('connect_error', (err) => reject(new Error(`Passenger socket error: ${err.message}`)));
    }),
  ]);

  // 3. Driver publishes a ride
  console.log('\n3. Driver publishes a new campus corridor ride...');
  const departureTime = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
  const publishRes = await fetch(`${API_BASE}/api/rides`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${driverToken}`,
    },
    body: JSON.stringify({
      origin: 'VIT Chennai Campus, Vandalur-Kelambakkam Road',
      destination: 'Tambaram Railway Station',
      departureTime,
      availableSeats: 3,
      costPerSeat: 50,
      vehicleId: vehicle.id,
      notes: 'Testing real-time event synchronisation',
    }),
  });

  if (!publishRes.ok) {
    const errText = await publishRes.text();
    throw new Error(`Failed to publish ride: ${publishRes.status} ${errText}`);
  }
  const publishedRide = await publishRes.json();
  const rideId = publishedRide.id;
  console.log(`✓ Ride published: ${rideId} (Origin: ${publishedRide.origin} -> Dest: ${publishedRide.destination}, Seats: ${publishedRide.availableSeats})`);

  // Passenger subscribes to the ride room for live seat changes
  passengerSocket.emit('subscribe_ride', { rideId });

  // 4. Passenger requests a seat -> Driver must receive BOOKING_CREATED over WebSocket
  console.log('\n4. Passenger requests 1 seat (Testing Driver real-time notification)...');

  const driverBookingPromise = new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TIMEOUT: Driver did not receive booking:created event within 4s')), 4000);
    driverSocket.on(APP_SOCKET_EVENTS.BOOKING_CREATED, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });

  const bookRes = await fetch(`${API_BASE}/api/bookings`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${passengerToken}`,
    },
    body: JSON.stringify({
      rideId,
      requestedSeats: 1,
      pickupDescription: 'Main Gate security booth',
    }),
  });

  if (!bookRes.ok) {
    const errText = await bookRes.text();
    throw new Error(`Failed to create booking: ${bookRes.status} ${errText}`);
  }
  const booking = await bookRes.json();
  const bookingId = booking.id;
  console.log(`✓ Booking requested via REST: ${bookingId} (status: ${booking.status})`);

  const driverReceivedEvent = await driverBookingPromise;
  console.log('✓ PASS: Driver received instantaneous WebSocket event:', driverReceivedEvent);

  // 5. Driver confirms booking -> Passenger must receive BOOKING_UPDATED and RIDE_SEATS_CHANGED
  console.log('\n5. Driver confirms booking (Testing Passenger real-time confirmation)...');

  const passengerConfirmPromise = new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TIMEOUT: Passenger did not receive booking:updated within 4s')), 4000);
    passengerSocket.on(APP_SOCKET_EVENTS.BOOKING_UPDATED, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });

  const seatsChangedPromise = new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TIMEOUT: Did not receive ride:seats_changed within 4s')), 4000);
    passengerSocket.on(APP_SOCKET_EVENTS.RIDE_SEATS_CHANGED, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });

  const confirmRes = await fetch(`${API_BASE}/api/bookings/${bookingId}/confirm`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${driverToken}`,
    },
  });

  if (!confirmRes.ok) {
    const errText = await confirmRes.text();
    throw new Error(`Failed to confirm booking: ${confirmRes.status} ${errText}`);
  }
  const confirmedBooking = await confirmRes.json();
  console.log(`✓ Booking confirmed via REST: ${confirmedBooking.id} (status: ${confirmedBooking.status})`);

  const passengerReceivedEvent = await passengerConfirmPromise;
  console.log('✓ PASS: Passenger received instantaneous confirmation over WebSocket:', passengerReceivedEvent);

  const seatUpdateEvent = await seatsChangedPromise;
  console.log('✓ PASS: Passenger received real-time seat update over WebSocket:', seatUpdateEvent);

  // 6. Milestone 8: Boarding OTP check
  console.log('\n6. Checking Passenger Boarding OTP...');
  const otpRes = await fetch(`${API_BASE}/api/bookings/${bookingId}/boarding-otp`, {
    headers: { Authorization: `Bearer ${passengerToken}` },
  });
  if (!otpRes.ok) {
    throw new Error(`Failed to retrieve boarding OTP: ${otpRes.status}`);
  }
  const otpData = await otpRes.json();
  console.log(`✓ Boarding OTP retrieved successfully: ${otpData.otp} (Valid until: ${otpData.expiresAt})`);

  // 7. Real-Time Chat: Passenger sends message -> Driver receives instantly
  console.log('\n7. Testing Real-Time Chat (Passenger -> Driver)...');

  // Passenger gets or creates conversation
  const convRes = await fetch(`${API_BASE}/api/chat/conversations/booking/${bookingId}`, {
    headers: { Authorization: `Bearer ${passengerToken}` },
  });
  if (!convRes.ok) {
    throw new Error(`Failed to get conversation: ${convRes.status}`);
  }
  const conversation = await convRes.json();
  const convId = conversation.id;
  console.log(`✓ Conversation active: ${convId}`);

  driverSocket.emit('subscribe_conversation', { conversationId: convId });

  const driverChatPromise = new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TIMEOUT: Driver did not receive chat:message within 4s')), 4000);
    driverSocket.on(APP_SOCKET_EVENTS.CHAT_MESSAGE, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });

  const sendMsgRes = await fetch(`${API_BASE}/api/chat/conversations/${convId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${passengerToken}`,
    },
    body: JSON.stringify({
      content: 'Hi! I am standing near the main gate arch.',
    }),
  });

  if (!sendMsgRes.ok) {
    throw new Error(`Failed to send message: ${sendMsgRes.status}`);
  }
  const sentMsg = await sendMsgRes.json();
  console.log(`✓ Message sent via REST: "${sentMsg.content}"`);

  const driverReceivedChat = await driverChatPromise;
  console.log('✓ PASS: Driver received instantaneous chat message over WebSocket:', {
    senderName: driverReceivedChat.senderName,
    content: driverReceivedChat.content,
  });

  // 8. Cancellation: Passenger cancels -> Driver receives real-time cancellation
  console.log('\n8. Passenger cancels booking (Testing Driver real-time cancellation notice)...');

  const driverCancelPromise = new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TIMEOUT: Driver did not receive booking:cancelled within 4s')), 4000);
    driverSocket.on(APP_SOCKET_EVENTS.BOOKING_CANCELLED, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });

  const cancelRes = await fetch(`${API_BASE}/api/bookings/${bookingId}/cancel`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${passengerToken}`,
    },
    body: JSON.stringify({ reason: 'Trip rescheduled' }),
  });

  if (!cancelRes.ok) {
    throw new Error(`Failed to cancel booking: ${cancelRes.status}`);
  }
  const cancelledBooking = await cancelRes.json();
  console.log(`✓ Booking cancelled via REST: ${cancelledBooking.id} (status: ${cancelledBooking.status})`);

  const driverReceivedCancel = await driverCancelPromise;
  console.log('✓ PASS: Driver received instantaneous cancellation over WebSocket:', driverReceivedCancel);

  // 9. Teardown sockets and cleanup
  console.log('\n9. Cleaning up test sockets and records...');
  driverSocket.disconnect();
  passengerSocket.disconnect();

  await prisma.message.deleteMany({ where: { conversationId: convId } });
  await prisma.conversation.deleteMany({ where: { id: convId } });
  await prisma.booking.deleteMany({ where: { id: bookingId } });
  await prisma.ride.deleteMany({ where: { id: rideId } });
  await prisma.vehicle.deleteMany({ where: { id: vehicle.id } });
  await prisma.user.deleteMany({ where: { id: { in: [driverUser.id, passengerUser.id] } } });
  await prisma.$disconnect();

  console.log('\n=================================================================');
  console.log('🎉 ALL REAL-TIME SYNCHRONISATION VERIFICATION CHECKS PASSED (100%)');
  console.log('=================================================================');
}

main().catch((err) => {
  console.error('\n❌ VERIFICATION FAILED:', err);
  prisma.$disconnect();
  process.exit(1);
});
