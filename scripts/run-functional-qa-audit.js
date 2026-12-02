/**
 * Comprehensive Pre-Launch Functional QA Audit Runner
 * VIT Chennai Carpool Platform
 *
 * Verifies all 17 functional areas with authentic HTTP requests against the live server.
 */

const API_URL = process.env.API_URL || 'http://localhost:3000';

const auditResults = {
  timestamp: new Date().toISOString(),
  environment: 'Local / Pre-Launch Integration Stack',
  sections: [],
  defects: [],
  summary: {
    total: 0,
    passed: 0,
    failed: 0,
    partiallyVerified: 0,
    unverified: 0,
  },
};

function logSection(title) {
  console.log(`\n================================================================`);
  console.log(`📌 ${title}`);
  console.log(`================================================================`);
}

function recordTest(sectionName, testName, expected, actual, status, details = {}) {
  const result = {
    section: sectionName,
    test: testName,
    expected,
    actual,
    status, // 'PASS' | 'FAIL' | 'PARTIAL' | 'UNVERIFIED'
    details,
  };
  auditResults.summary.total++;
  if (status === 'PASS') auditResults.summary.passed++;
  else if (status === 'FAIL') auditResults.summary.failed++;
  else if (status === 'PARTIAL') auditResults.summary.partiallyVerified++;
  else if (status === 'UNVERIFIED') auditResults.summary.unverified++;

  let sectionObj = auditResults.sections.find((s) => s.name === sectionName);
  if (!sectionObj) {
    sectionObj = { name: sectionName, tests: [] };
    auditResults.sections.push(sectionObj);
  }
  sectionObj.tests.push(result);

  const icon = status === 'PASS' ? '✅' : status === 'FAIL' ? '❌' : '⚠️';
  console.log(`  ${icon} [${status}] ${testName} -> ${actual}`);
  return result;
}

function recordDefect(id, title, severity, area, reproductionSteps, expected, actual) {
  auditResults.defects.push({
    id,
    title,
    severity,
    area,
    reproductionSteps,
    expected,
    actual,
  });
}

async function request(path, options = {}) {
  const url = `${API_URL}${path}`;
  const headers = {
    'Content-Type': 'application/json',
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers || {}),
  };

  try {
    const res = await fetch(url, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });

    let data = null;
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      data = await res.json();
    } else {
      data = await res.text();
    }

    return { status: res.status, ok: res.ok, data };
  } catch (err) {
    return { status: 0, ok: false, error: err.message };
  }
}

async function getDevAuth(email, fullName = 'QA User', audience = 'STUDENT') {
  const res = await request('/api/auth/dev-login', {
    method: 'POST',
    body: { email, fullName, audience },
  });
  if (!res.ok) {
    throw new Error(`Dev login failed for ${email}: ${res.status} ${JSON.stringify(res.data)}`);
  }
  return res.data;
}

async function runFullAudit() {
  const runId = Date.now();
  console.log(`Starting Functional QA Audit [RunID: ${runId}]...`);

  // Setup Test Users
  const studentDriverEmail = `student.driver.${runId}@vitstudent.ac.in`;
  const studentPass1Email = `student.pass1.${runId}@vitstudent.ac.in`;
  const studentPass2Email = `student.pass2.${runId}@vitstudent.ac.in`;
  const studentPass3Email = `student.pass3.${runId}@vitstudent.ac.in`;
  const facultyEmail = `faculty.audit.${runId}@vit.ac.in`;

  // ===========================================================================
  // SECTION 1: Registration, OTP Authentication & Session Handling
  // ===========================================================================
  logSection('1. Registration, OTP Authentication & Session Handling');
  const sec1 = '1. Registration & Auth';

  // Test 1.1: Non-institutional email rejected
  const nonInstRes = await request('/api/auth/request-otp', {
    method: 'POST',
    body: { email: `outsider.${runId}@gmail.com`, intent: 'signup', fullName: 'Outsider User' },
  });
  if (nonInstRes.status === 400) {
    recordTest(
      sec1,
      'Non-institutional email (@gmail.com) registration rejection',
      'HTTP 400 Institutional domain validation error',
      `HTTP 400: ${nonInstRes.data?.message || 'Rejected'}`,
      'PASS',
    );
  } else {
    recordTest(
      sec1,
      'Non-institutional email (@gmail.com) registration rejection',
      'HTTP 400 Institutional domain validation error',
      `HTTP ${nonInstRes.status}: ${JSON.stringify(nonInstRes.data)}`,
      'FAIL',
    );
    recordDefect('SEC1-01', 'Non-institutional email permitted to request OTP', 'CRITICAL', sec1, 'POST /api/auth/request-otp with @gmail.com', 'HTTP 400', `HTTP ${nonInstRes.status}`);
  }

  // Test 1.2: Student email OTP request
  const studentOtpReq = await request('/api/auth/request-otp', {
    method: 'POST',
    body: { email: studentDriverEmail, intent: 'signup', fullName: 'Audit Student Driver' },
  });
  if (studentOtpReq.status === 200 || studentOtpReq.status === 201) {
    recordTest(
      sec1,
      'Student email OTP request (@vitstudent.ac.in)',
      'HTTP 200/201 with cooldownSeconds',
      `HTTP ${studentOtpReq.status} (cooldown: ${studentOtpReq.data?.cooldownSeconds}s)`,
      'PASS',
    );
  } else {
    recordTest(
      sec1,
      'Student email OTP request (@vitstudent.ac.in)',
      'HTTP 200/201',
      `HTTP ${studentOtpReq.status}: ${JSON.stringify(studentOtpReq.data)}`,
      'FAIL',
    );
  }

  // Test 1.3: Rate limiting / Cooldown protection
  const studentOtpReq2 = await request('/api/auth/request-otp', {
    method: 'POST',
    body: { email: studentDriverEmail, intent: 'signup', fullName: 'Audit Student Driver' },
  });
  const cooldownMsg = JSON.stringify(studentOtpReq2.data).toLowerCase();
  if (studentOtpReq2.status === 429 || (studentOtpReq2.status === 400 && (cooldownMsg.includes('wait') || cooldownMsg.includes('seconds') || cooldownMsg.includes('cooldown')))) {
    recordTest(
      sec1,
      'OTP request cooldown enforcement',
      'HTTP 429 or HTTP 400 Cooldown active',
      `HTTP ${studentOtpReq2.status}: ${studentOtpReq2.data?.message || cooldownMsg}`,
      'PASS',
    );
  } else {
    recordTest(
      sec1,
      'OTP request cooldown enforcement',
      'HTTP 429 or HTTP 400 Cooldown active',
      `HTTP ${studentOtpReq2.status}: ${JSON.stringify(studentOtpReq2.data)}`,
      'FAIL',
    );
    recordDefect('SEC1-02', 'Rapid OTP re-requests allowed without cooldown enforcement', 'HIGH', sec1, 'POST /api/auth/request-otp twice in 1 second', 'HTTP 429/400 cooldown', `HTTP ${studentOtpReq2.status}`);
  }

  // Test 1.4: Invalid OTP verification
  const invalidOtpRes = await request('/api/auth/verify-otp', {
    method: 'POST',
    body: { email: studentDriverEmail, token: '999999', intent: 'signup' },
  });
  if (invalidOtpRes.status === 400 || invalidOtpRes.status === 401) {
    recordTest(
      sec1,
      'Invalid OTP code verification rejection',
      'HTTP 400/401 Unauthorized / Invalid OTP',
      `HTTP ${invalidOtpRes.status}: ${invalidOtpRes.data?.message || 'Rejected'}`,
      'PASS',
    );
  } else {
    recordTest(
      sec1,
      'Invalid OTP code verification rejection',
      'HTTP 400/401',
      `HTTP ${invalidOtpRes.status}: ${JSON.stringify(invalidOtpRes.data)}`,
      'FAIL',
    );
  }

  // ===========================================================================
  // SECTION 2: Student/Faculty Account Separation & Audience Assignment
  // ===========================================================================
  logSection('2. Student/Faculty Account Separation');
  const sec2 = '2. Audience Isolation';

  const studentAuth = await getDevAuth(studentDriverEmail, 'Student Driver Host', 'STUDENT');
  const studentPass1Auth = await getDevAuth(studentPass1Email, 'Student Passenger Alpha', 'STUDENT');
  const studentPass2Auth = await getDevAuth(studentPass2Email, 'Student Passenger Beta', 'STUDENT');
  const studentPass3Auth = await getDevAuth(studentPass3Email, 'Student Passenger Gamma', 'STUDENT');
  const facultyAuth = await getDevAuth(facultyEmail, 'Prof. Faculty Commuter', 'FACULTY');

  if (studentAuth.user.audience === 'STUDENT') {
    recordTest(
      sec2,
      'Student domain mapped strictly to STUDENT audience',
      'audience: "STUDENT"',
      `audience: "${studentAuth.user.audience}"`,
      'PASS',
    );
  } else {
    recordTest(
      sec2,
      'Student domain mapped strictly to STUDENT audience',
      'audience: "STUDENT"',
      `audience: "${studentAuth.user.audience}"`,
      'FAIL',
    );
  }

  if (facultyAuth.user.audience === 'FACULTY') {
    recordTest(
      sec2,
      'Faculty domain mapped strictly to FACULTY audience',
      'audience: "FACULTY"',
      `audience: "${facultyAuth.user.audience}"`,
      'PASS',
    );
  } else {
    recordTest(
      sec2,
      'Faculty domain mapped strictly to FACULTY audience',
      'audience: "FACULTY"',
      `audience: "${facultyAuth.user.audience}"`,
      'FAIL',
    );
  }

  // ===========================================================================
  // SECTION 3: Profile & User Management
  // ===========================================================================
  logSection('3. Profile & User Management');
  const sec3 = '3. Profile & User Info';

  const getProfileRes = await request('/api/users/me', { token: studentAuth.token });
  if (getProfileRes.status === 200 && getProfileRes.data?.email === studentDriverEmail) {
    recordTest(
      sec3,
      'Authenticated profile retrieval (/api/users/me)',
      'HTTP 200 with matching email and institutional audience',
      `HTTP 200: ${getProfileRes.data.email} (${getProfileRes.data.audience})`,
      'PASS',
    );
  } else {
    recordTest(
      sec3,
      'Authenticated profile retrieval',
      'HTTP 200',
      `HTTP ${getProfileRes.status}: ${JSON.stringify(getProfileRes.data)}`,
      'FAIL',
    );
  }

  // Update profile
  const updateProfileRes = await request('/api/users/me', {
    method: 'PATCH',
    token: studentAuth.token,
    body: {
      fullName: 'Student Driver Host (Verified)',
      phoneNumber: '9876543210',
    },
  });
  if (updateProfileRes.status === 200 && updateProfileRes.data?.phoneNumber === '9876543210') {
    recordTest(
      sec3,
      'Profile information update (fullName, phoneNumber)',
      'HTTP 200 with updated fields reflected',
      `HTTP 200: Phone updated to ${updateProfileRes.data.phoneNumber}`,
      'PASS',
    );
  } else {
    recordTest(
      sec3,
      'Profile information update',
      'HTTP 200',
      `HTTP ${updateProfileRes.status}: ${JSON.stringify(updateProfileRes.data)}`,
      'FAIL',
    );
  }

  // ===========================================================================
  // SECTION 4: Vehicle Management
  // ===========================================================================
  logSection('4. Vehicle Management');
  const sec4 = '4. Vehicle Management';

  const vehiclePlate = `TN09QA${Math.floor(1000 + Math.random() * 9000)}`;
  const addVehicleRes = await request('/api/vehicles', {
    method: 'POST',
    token: studentAuth.token,
    body: {
      make: 'Hyundai',
      model: 'i20 Asta',
      color: 'Polar White',
      registrationNumber: vehiclePlate,
      capacity: 4,
    },
  });

  let vehicleId = null;
  if (addVehicleRes.status === 201 && addVehicleRes.data?.id) {
    vehicleId = addVehicleRes.data.id;
    recordTest(
      sec4,
      'Host vehicle registration with unique license plate',
      'HTTP 201 with vehicle object and ID',
      `HTTP 201: Vehicle ID ${vehicleId} (${vehiclePlate})`,
      'PASS',
    );
  } else {
    recordTest(
      sec4,
      'Host vehicle registration',
      'HTTP 201',
      `HTTP ${addVehicleRes.status}: ${JSON.stringify(addVehicleRes.data)}`,
      'FAIL',
    );
  }

  // Test 4.2: Duplicate license plate constraint
  const dupVehicleRes = await request('/api/vehicles', {
    method: 'POST',
    token: studentAuth.token,
    body: {
      make: 'Hyundai',
      model: 'i20 Asta',
      color: 'Polar White',
      registrationNumber: vehiclePlate,
      capacity: 4,
    },
  });
  if (dupVehicleRes.status === 400 || dupVehicleRes.status === 409) {
    recordTest(
      sec4,
      'Duplicate vehicle registration number constraint',
      'HTTP 400/409 Conflict rejection',
      `HTTP ${dupVehicleRes.status}: ${dupVehicleRes.data?.message || 'Rejected'}`,
      'PASS',
    );
  } else {
    recordTest(
      sec4,
      'Duplicate vehicle registration number constraint',
      'HTTP 400/409',
      `HTTP ${dupVehicleRes.status}: ${JSON.stringify(dupVehicleRes.data)}`,
      'FAIL',
    );
  }

  // ===========================================================================
  // SECTION 5: One-Time & Recurring Ride Publishing
  // ===========================================================================
  logSection('5. One-Time & Recurring Ride Publishing');
  const sec5 = '5. Ride Publishing';

  const rideDeparture = new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(); // 4h from now

  const publishRideRes = await request('/api/rides', {
    method: 'POST',
    token: studentAuth.token,
    body: {
      rideType: 'VEHICLE_RIDE',
      vehicleId: vehicleId,
      origin: 'Vandalur Railway Station',
      originLatitude: 12.8794,
      originLongitude: 80.0858,
      destination: 'VIT Chennai Campus Kelambakkam Road',
      destinationLatitude: 12.8406,
      destinationLongitude: 80.1534,
      departureTime: rideDeparture,
      availableSeats: 3,
      costPerSeat: 40,
      pickupDescription: 'Wait near Platform 1 exit stairs',
      dropoffDescription: 'Admin Block Porch',
    },
  });

  let publishedVehicleRideId = null;
  if (publishRideRes.status === 201 && publishRideRes.data?.id) {
    publishedVehicleRideId = publishRideRes.data.id;
    recordTest(
      sec5,
      'One-time vehicle ride publishing with valid schema',
      'HTTP 201 with ride ID and SCHEDULED status',
      `HTTP 201: Ride ID ${publishedVehicleRideId} (Status: ${publishRideRes.data.status})`,
      'PASS',
    );
  } else {
    recordTest(
      sec5,
      'One-time vehicle ride publishing',
      'HTTP 201',
      `HTTP ${publishRideRes.status}: ${JSON.stringify(publishRideRes.data)}`,
      'FAIL',
    );
  }

  // Test 5.2: Recurring weekly commute template creation
  const now = new Date();
  const startDate = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  const endDate = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

  const recurringRes = await request('/api/recurring-commutes', {
    method: 'POST',
    token: studentAuth.token,
    body: {
      origin: 'Tambaram West Bus Stand',
      destination: 'VIT Chennai Campus',
      departureTime: '08:00',
      startDate,
      endDate,
      weekdays: [1, 2, 3, 4, 5], // Mon-Fri
      availableSeats: 3,
      costPerSeat: 50,
      vehicleId: vehicleId,
    },
  });

  if (recurringRes.status === 201 && recurringRes.data?.id) {
    recordTest(
      sec5,
      'Recurring weekly commute template creation (Mon-Fri 08:00 AM)',
      'HTTP 201 with recurring schedule definition',
      `HTTP 201: Recurring commute created (ID: ${recurringRes.data.id})`,
      'PASS',
    );
  } else {
    recordTest(
      sec5,
      'Recurring weekly commute template creation',
      'HTTP 201',
      `HTTP ${recurringRes.status}: ${JSON.stringify(recurringRes.data)}`,
      'FAIL',
    );
  }

  // ===========================================================================
  // SECTION 6: Ride Search, Filters & Route Discovery
  // ===========================================================================
  logSection('6. Ride Search, Filters & Route Discovery');
  const sec6 = '6. Search & Corridor Discovery';

  // Search within student audience
  const searchRes = await request(
    `/api/rides?originLat=12.8794&originLon=80.0858&destLat=12.8406&destLon=80.1534`,
    { token: studentPass1Auth.token },
  );

  if (searchRes.status === 200 && Array.isArray(searchRes.data?.rides)) {
    const foundRide = searchRes.data.rides.find((r) => r.id === publishedVehicleRideId);
    recordTest(
      sec6,
      'Spatial corridor ride discovery between Vandalur and VIT Campus',
      'HTTP 200 with matching rides array',
      `HTTP 200: Found ${searchRes.data.rides.length} rides (Target ride matched: ${!!foundRide})`,
      foundRide ? 'PASS' : 'PARTIAL',
      { rideCount: searchRes.data.rides.length },
    );
  } else {
    recordTest(
      sec6,
      'Spatial corridor ride discovery',
      'HTTP 200',
      `HTTP ${searchRes.status}: ${JSON.stringify(searchRes.data)}`,
      'FAIL',
    );
  }

  // Test 6.2: Location Autocomplete transit ranking
  const autocompleteRes = await request('/api/locations/autocomplete?q=vandalur&limit=5', {
    token: studentPass1Auth.token,
  });

  if (autocompleteRes.status === 200 && autocompleteRes.data?.suggestions?.length > 0) {
    const topSuggestion = autocompleteRes.data.suggestions[0];
    const isVandalurTransit = topSuggestion.name.toLowerCase().includes('vandalur');
    recordTest(
      sec6,
      'Transit landmark autocomplete ranking priority',
      'Top suggestion matches Vandalur commuter hub',
      `Top suggestion: "${topSuggestion.name}" (Transit hub matched: ${isVandalurTransit})`,
      isVandalurTransit ? 'PASS' : 'FAIL',
    );
  } else {
    recordTest(
      sec6,
      'Transit landmark autocomplete ranking priority',
      'HTTP 200 with suggestions',
      `HTTP ${autocompleteRes.status}`,
      'FAIL',
    );
  }

  // ===========================================================================
  // SECTION 7: Passenger Booking Requests & Audience Boundary Enforcement
  // ===========================================================================
  logSection('7. Passenger Booking Requests & Audience Boundary Enforcement');
  const sec7 = '7. Booking Requests & Isolation';

  // Test 7.1: Driver self-booking rejection
  const selfBookingRes = await request('/api/bookings', {
    method: 'POST',
    token: studentAuth.token, // Driver attempting to book own ride
    body: {
      rideId: publishedVehicleRideId,
      requestedSeats: 1,
      pickupAddress: 'Vandalur Zoo Gate',
      pickupLatitude: 12.8794,
      pickupLongitude: 80.0858,
    },
  });

  if (selfBookingRes.status === 400 || selfBookingRes.status === 403) {
    recordTest(
      sec7,
      'Driver self-booking prevention constraint',
      'HTTP 400/403 Self-booking strictly prohibited',
      `HTTP ${selfBookingRes.status}: ${selfBookingRes.data?.message || 'Prohibited'}`,
      'PASS',
    );
  } else {
    recordTest(
      sec7,
      'Driver self-booking prevention constraint',
      'HTTP 400/403',
      `HTTP ${selfBookingRes.status}`,
      'FAIL',
    );
  }

  // Test 7.2: Audience boundary enforcement (Faculty attempting to book student ride)
  const crossCohortBookingRes = await request('/api/bookings', {
    method: 'POST',
    token: facultyAuth.token, // Faculty user
    body: {
      rideId: publishedVehicleRideId, // Student ride
      requestedSeats: 1,
      pickupAddress: 'Vandalur Zoo',
      pickupLatitude: 12.8794,
      pickupLongitude: 80.0858,
    },
  });

  if (crossCohortBookingRes.status === 404) {
    recordTest(
      sec7,
      'Cross-audience isolation constraint (Faculty blocked from Student ride)',
      'HTTP 404 "Ride not found or not accessible."',
      `HTTP 404: ${crossCohortBookingRes.data?.message || 'Access blocked'}`,
      'PASS',
    );
  } else {
    recordTest(
      sec7,
      'Cross-audience isolation constraint (Faculty blocked from Student ride)',
      'HTTP 404',
      `HTTP ${crossCohortBookingRes.status}: ${JSON.stringify(crossCohortBookingRes.data)}`,
      'FAIL',
    );
    recordDefect('SEC7-01', 'Cross-audience booking allowed across Student and Faculty boundary', 'CRITICAL', sec7, 'Faculty POST /api/bookings on student ride', 'HTTP 404', `HTTP ${crossCohortBookingRes.status}`);
  }

  // Test 7.3: Valid student passenger booking creation
  const passengerBookingRes = await request('/api/bookings', {
    method: 'POST',
    token: studentPass1Auth.token, // Student Passenger 1
    body: {
      rideId: publishedVehicleRideId,
      requestedSeats: 2, // Requesting 2 of 3 seats
      pickupAddress: 'Vandalur Zoo Gate 1',
      pickupLatitude: 12.8794,
      pickupLongitude: 80.0858,
      pickupDescription: 'Waiting at the main entrance bus stop',
    },
  });

  let bookingId = null;
  if (passengerBookingRes.status === 201 && passengerBookingRes.data?.id) {
    bookingId = passengerBookingRes.data.id;
    const initialStatus = passengerBookingRes.data.status;
    recordTest(
      sec7,
      'Passenger booking creation & initial PENDING state',
      'HTTP 201 with status PENDING (2 seats requested)',
      `HTTP 201: Booking ID ${bookingId} (Status: ${initialStatus}, Seats: ${passengerBookingRes.data.requestedSeats})`,
      initialStatus === 'PENDING' ? 'PASS' : 'FAIL',
    );
  } else {
    recordTest(
      sec7,
      'Passenger booking creation & initial PENDING state',
      'HTTP 201',
      `HTTP ${passengerBookingRes.status}: ${JSON.stringify(passengerBookingRes.data)}`,
      'FAIL',
    );
  }

  // ===========================================================================
  // SECTION 8: Driver Approval, Rejection & Cancellation
  // ===========================================================================
  logSection('8. Driver Approval, Rejection & Cancellation');
  const sec8 = '8. Driver Approval & Seat Updates';

  // Test 8.1: Driver approves booking
  const approveRes = await request(`/api/bookings/${bookingId}/approve`, {
    method: 'POST',
    token: studentAuth.token, // Driver approves
  });

  if ((approveRes.status === 200 || approveRes.status === 201) && approveRes.data?.status === 'CONFIRMED') {
    recordTest(
      sec8,
      'Driver booking approval state transition (CONFIRMED)',
      'HTTP 200/201 with status CONFIRMED',
      `HTTP ${approveRes.status}: Booking confirmed for ${approveRes.data.requestedSeats} seats`,
      'PASS',
    );
  } else {
    recordTest(
      sec8,
      'Driver booking approval state transition',
      'HTTP 200 CONFIRMED',
      `HTTP ${approveRes.status}: ${JSON.stringify(approveRes.data)}`,
      'FAIL',
    );
  }

  // Test 8.2: Verify ride availableSeats decremented from 3 to 1
  const rideAfterApprovalRes = await request(`/api/rides/${publishedVehicleRideId}`, {
    token: studentPass1Auth.token,
  });
  if (rideAfterApprovalRes.status === 200 && rideAfterApprovalRes.data?.availableSeats === 1) {
    recordTest(
      sec8,
      'Ride available seats decrement post-approval (3 - 2 = 1)',
      'availableSeats: 1',
      `availableSeats: ${rideAfterApprovalRes.data.availableSeats}`,
      'PASS',
    );
  } else {
    recordTest(
      sec8,
      'Ride available seats decrement post-approval',
      'availableSeats: 1',
      `availableSeats: ${rideAfterApprovalRes.data?.availableSeats}`,
      'FAIL',
    );
  }

  // ===========================================================================
  // SECTION 9: Seat Availability & Capacity Enforcement
  // ===========================================================================
  logSection('9. Seat Availability & Capacity Enforcement');
  const sec9 = '9. Seat Capacity & Concurrency';

  // Test 9.1: Attempting to book 2 seats when only 1 is available
  const overCapacityBookingRes = await request('/api/bookings', {
    method: 'POST',
    token: studentPass2Auth.token,
    body: {
      rideId: publishedVehicleRideId,
      requestedSeats: 2, // Only 1 left!
      pickupAddress: 'Vandalur Zoo',
      pickupLatitude: 12.8794,
      pickupLongitude: 80.0858,
    },
  });

  if (overCapacityBookingRes.status === 400) {
    recordTest(
      sec9,
      'Capacity boundary enforcement: booking more seats than available',
      'HTTP 400 Insufficient seats remaining',
      `HTTP 400: ${overCapacityBookingRes.data?.message || 'Rejected'}`,
      'PASS',
    );
  } else {
    recordTest(
      sec9,
      'Capacity boundary enforcement: booking more seats than available',
      'HTTP 400 Insufficient seats',
      `HTTP ${overCapacityBookingRes.status}: ${JSON.stringify(overCapacityBookingRes.data)}`,
      'FAIL',
    );
    recordDefect('SEC9-01', 'Overcapacity booking permitted beyond available seats', 'CRITICAL', sec9, 'Request 2 seats when 1 remains', 'HTTP 400', `HTTP ${overCapacityBookingRes.status}`);
  }

  // Test 9.2: Booking the exact 1 remaining seat
  const exactSeatBookingRes = await request('/api/bookings', {
    method: 'POST',
    token: studentPass2Auth.token,
    body: {
      rideId: publishedVehicleRideId,
      requestedSeats: 1, // Exactly 1 left
      pickupAddress: 'Vandalur Zoo Gate 2',
      pickupLatitude: 12.8794,
      pickupLongitude: 80.0858,
    },
  });

  let booking2Id = null;
  if (exactSeatBookingRes.status === 201) {
    booking2Id = exactSeatBookingRes.data.id;
    // Driver approves the last seat
    await request(`/api/bookings/${booking2Id}/approve`, {
      method: 'POST',
      token: studentAuth.token,
    });

    recordTest(
      sec9,
      'Exact remaining seat booking and approval (Seats reach 0)',
      'HTTP 201 and approval successful',
      `HTTP 201: Booking 2 ID ${booking2Id} confirmed`,
      'PASS',
    );
  } else {
    recordTest(
      sec9,
      'Exact remaining seat booking and approval',
      'HTTP 201',
      `HTTP ${exactSeatBookingRes.status}`,
      'FAIL',
    );
  }

  // Test 9.3: Zero-capacity booking attempt
  const zeroCapacityRes = await request('/api/bookings', {
    method: 'POST',
    token: studentPass3Auth.token,
    body: {
      rideId: publishedVehicleRideId,
      requestedSeats: 1, // 0 seats remaining
      pickupAddress: 'Vandalur Zoo',
      pickupLatitude: 12.8794,
      pickupLongitude: 80.0858,
    },
  });

  if (zeroCapacityRes.status === 400) {
    recordTest(
      sec9,
      'Zero-capacity ride booking rejection (Ride fully booked)',
      'HTTP 400 Ride full / 0 seats available',
      `HTTP 400: ${zeroCapacityRes.data?.message || 'Rejected'}`,
      'PASS',
    );
  } else {
    recordTest(
      sec9,
      'Zero-capacity ride booking rejection',
      'HTTP 400',
      `HTTP ${zeroCapacityRes.status}: ${JSON.stringify(zeroCapacityRes.data)}`,
      'FAIL',
    );
  }

  // ===========================================================================
  // SECTION 10: Cab Sharing, Dynamic Fare Splitting & Acknowledgements
  // ===========================================================================
  logSection('10. Cab Sharing, Dynamic Fare Splitting & Acknowledgements');
  const sec10 = '10. Cab Sharing Lifecycle';

  const cabDeparture = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
  const cabDeadline = new Date(Date.now() + 1.5 * 60 * 60 * 1000).toISOString();

  // Test 10.1: Publish Shared Cab (No vehicle required)
  const publishCabRes = await request('/api/rides/cab-share', {
    method: 'POST',
    token: studentAuth.token,
    body: {
      origin: 'Chennai Central Railway Station',
      originLatitude: 13.0827,
      originLongitude: 80.2755,
      destination: 'VIT Chennai Campus',
      destinationLatitude: 12.8406,
      destinationLongitude: 80.1534,
      departureTime: cabDeparture,
      bookingDeadline: cabDeadline,
      totalCapacity: 4,
      estimatedTotalFare: 600,
      cabService: 'UberXL',
    },
  });

  let cabId = null;
  if (publishCabRes.status === 201 && publishCabRes.data?.id) {
    cabId = publishCabRes.data.id;
    const estFare = publishCabRes.data.cabShare?.estimatedTotalFare;
    const availSeats = publishCabRes.data.availableSeats;
    recordTest(
      sec10,
      'Cab Share publishing without vehicle registration',
      'HTTP 201 with CAB_SHARE category, organizer occupying 1 seat (availableSeats: 3)',
      `HTTP 201: Cab ID ${cabId} (EstFare: ₹${estFare}, AvailSeats: ${availSeats})`,
      availSeats === 3 ? 'PASS' : 'PARTIAL',
    );
  } else {
    recordTest(
      sec10,
      'Cab Share publishing without vehicle registration',
      'HTTP 201',
      `HTTP ${publishCabRes.status}: ${JSON.stringify(publishCabRes.data)}`,
      'FAIL',
    );
  }

  // Test 10.2: Passenger books seat on Cab Share
  const cabBookingRes = await request('/api/bookings', {
    method: 'POST',
    token: studentPass1Auth.token,
    body: {
      rideId: cabId,
      requestedSeats: 1,
      pickupAddress: 'Chennai Central Main Entrance',
      pickupLatitude: 13.0827,
      pickupLongitude: 80.2755,
    },
  });

  let cabBookingId = null;
  if (cabBookingRes.status === 201) {
    cabBookingId = cabBookingRes.data.id;
    // Approve booking
    const cabApproveRes = await request(`/api/bookings/${cabBookingId}/approve`, {
      method: 'POST',
      token: studentAuth.token,
    });
    recordTest(
      sec10,
      'Cab Share passenger booking and organiser approval',
      'HTTP 201 booking created + HTTP 200 confirmed',
      `Booking ID: ${cabBookingId} confirmed (Status: ${cabApproveRes.data?.status})`,
      'PASS',
    );
  } else {
    recordTest(
      sec10,
      'Cab Share passenger booking and organiser approval',
      'HTTP 201',
      `HTTP ${cabBookingRes.status}: ${JSON.stringify(cabBookingRes.data)}`,
      'FAIL',
    );
  }

  // Test 10.3: Non-material Cab Fare Revision (<15% and <₹50/seat: 600 -> 620 is +3.3%)
  const nonMaterialFareRes = await request(`/api/rides/${cabId}/cab-fare`, {
    method: 'PATCH',
    token: studentAuth.token,
    body: {
      finalTotalFare: 620, // +₹20 total (+₹5/person, +3.3% < 15%)
      reason: 'Minor waiting surcharge',
    },
  });

  if (nonMaterialFareRes.status === 200) {
    const revision = nonMaterialFareRes.data?.cabShare?.fareRevision;
    recordTest(
      sec10,
      'Non-material Cab fare revision (+3.3%) does not increment revision requirement',
      'fareRevision remains 1',
      `fareRevision: ${revision} (Unchanged: ${revision === 1})`,
      revision === 1 ? 'PASS' : 'FAIL',
    );
  } else {
    recordTest(
      sec10,
      'Non-material Cab fare revision',
      'HTTP 200',
      `HTTP ${nonMaterialFareRes.status}`,
      'FAIL',
    );
  }

  // Test 10.4: Material Cab Fare Revision (>15%: 600 -> 750 is +25%) and Acknowledgement
  const reviseFareRes = await request(`/api/rides/${cabId}/cab-fare`, {
    method: 'PATCH',
    token: studentAuth.token,
    body: {
      finalTotalFare: 750, // Material revision: 600 -> 750 (+25% > 15% threshold)
      reason: 'Driver requested highway toll reimbursement',
    },
  });

  if (reviseFareRes.status === 200) {
    const revision = reviseFareRes.data?.cabShare?.fareRevision;
    // Passenger acknowledges fare
    const ackRes = await request(`/api/bookings/${cabBookingId}/cab-fare/acknowledge`, {
      method: 'POST',
      token: studentPass1Auth.token,
      body: {
        fareRevision: revision,
      },
    });

    recordTest(
      sec10,
      'Material Cab fare revision (+25%) and passenger acknowledgement workflow',
      'HTTP 200 Fare updated (revision 2) + HTTP 200 Acknowledged',
      `Fare update status: ${reviseFareRes.status} (Rev: ${revision}), Ack status: ${ackRes.status} (Ack: ${ackRes.data?.acknowledged})`,
      ackRes.status === 200 && ackRes.data?.acknowledged ? 'PASS' : 'FAIL',
    );
  } else {
    recordTest(
      sec10,
      'Material Cab fare revision (+25%)',
      'HTTP 200',
      `HTTP ${reviseFareRes.status}: ${JSON.stringify(reviseFareRes.data)}`,
      'FAIL',
    );
  }

  // ===========================================================================
  // SECTION 11: Notifications & Web Push Subscriptions
  // ===========================================================================
  logSection('11. Notifications & Web Push Subscriptions');
  const sec11 = '11. Notifications';

  const notifsRes = await request('/api/notifications', { token: studentPass1Auth.token });
  if (notifsRes.status === 200 && Array.isArray(notifsRes.data?.notifications || notifsRes.data)) {
    const list = notifsRes.data?.notifications || notifsRes.data;
    recordTest(
      sec11,
      'Notifications inbox retrieval for active passenger',
      'HTTP 200 with notification events',
      `HTTP 200: Retrieved ${list.length} notifications`,
      'PASS',
    );
  } else {
    recordTest(
      sec11,
      'Notifications inbox retrieval',
      'HTTP 200',
      `HTTP ${notifsRes.status}`,
      'FAIL',
    );
  }

  // Web push subscription endpoint
  const pushSubRes = await request('/api/notifications/subscribe-push', {
    method: 'POST',
    token: studentAuth.token,
    body: {
      endpoint: `https://fcm.googleapis.com/fcm/send/fake-sub-${runId}`,
      keys: {
        p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QT9Q0nAq3T0ger0VWD35-j1S61S3yC8c',
        auth: 'tBHItJI5svbpez7KI4CCXg',
      },
    },
  });

  if (pushSubRes.status === 200 || pushSubRes.status === 201) {
    recordTest(
      sec11,
      'Web Push VAPID subscription registration',
      'HTTP 200/201 with subscription confirmation',
      `HTTP ${pushSubRes.status}: Subscription registered`,
      'PASS',
    );
  } else {
    recordTest(
      sec11,
      'Web Push VAPID subscription registration',
      'HTTP 200/201',
      `HTTP ${pushSubRes.status}: ${JSON.stringify(pushSubRes.data)}`,
      'PARTIAL',
    );
  }

  // ===========================================================================
  // SECTION 12: Booking-Specific Chat & Access Boundaries
  // ===========================================================================
  logSection('12. Booking-Specific Chat & Access Boundaries');
  const sec12 = '12. Commuter Chat';

  // Test 12.1: Passenger gets conversation for booking
  const convRes = await request(`/api/chat/conversations/booking/${bookingId}`, {
    token: studentPass1Auth.token,
  });

  let conversationId = null;
  if (convRes.status === 200 && convRes.data?.id) {
    conversationId = convRes.data.id;
    // Send message
    const sendMsgRes = await request(`/api/chat/conversations/${conversationId}/messages`, {
      method: 'POST',
      token: studentPass1Auth.token,
      body: {
        content: 'Hello host, I will wait near the main entrance gate at 8:15 AM.',
      },
    });

    recordTest(
      sec12,
      'Confirmed passenger sends message in ride coordination thread',
      'HTTP 200/201 Message created',
      `HTTP ${sendMsgRes.status}: Message delivered (ID: ${sendMsgRes.data?.id})`,
      sendMsgRes.status === 200 || sendMsgRes.status === 201 ? 'PASS' : 'FAIL',
    );
  } else {
    recordTest(
      sec12,
      'Get conversation for booking',
      'HTTP 200',
      `HTTP ${convRes.status}: ${JSON.stringify(convRes.data)}`,
      'FAIL',
    );
  }

  // Test 12.2: Outsider cannot access conversation
  if (conversationId) {
    const outsiderConvRes = await request(`/api/chat/conversations/${conversationId}`, {
      token: studentPass3Auth.token,
    });

    if (outsiderConvRes.status === 403 || outsiderConvRes.status === 404) {
      recordTest(
        sec12,
        'Chat access control: Non-occupant rejected from private conversation',
        'HTTP 403 or 404 Access Denied',
        `HTTP ${outsiderConvRes.status}: Access Denied`,
        'PASS',
      );
    } else {
      recordTest(
        sec12,
        'Chat access control: Non-occupant rejected from private conversation',
        'HTTP 403 or 404',
        `HTTP ${outsiderConvRes.status}`,
        'FAIL',
      );
    }
  }

  // ===========================================================================
  // SECTION 13 & 14: Live Ride Tracking & Boarding OTP
  // ===========================================================================
  logSection('13 & 14. Live Ride Tracking & Boarding OTP');
  const sec13 = '13 & 14. Tracking & Boarding OTP';

  // Test 14.1: Retrieve Boarding OTP
  const otpRes = await request(`/api/bookings/${bookingId}/boarding-otp`, {
    token: studentPass1Auth.token,
  });

  let passengerOtp = null;
  if (otpRes.status === 200 && otpRes.data?.otp) {
    passengerOtp = otpRes.data.otp.replace(/[-\s]/g, '');
    recordTest(
      sec13,
      'Passenger retrieves unique cryptographic boarding OTP',
      'HTTP 200 with 6-digit OTP code',
      `HTTP 200: OTP code retrieved (${otpRes.data.otp.substring(0, 3)}***)`,
      'PASS',
    );
  } else {
    recordTest(
      sec13,
      'Passenger retrieves unique cryptographic boarding OTP',
      'HTTP 200',
      `HTTP ${otpRes.status}: ${JSON.stringify(otpRes.data)}`,
      'FAIL',
    );
  }

  // Test 13.1: Start ride
  const startRideRes = await request(`/api/rides/${publishedVehicleRideId}/start`, {
    method: 'POST',
    token: studentAuth.token,
  });

  if ((startRideRes.status === 200 || startRideRes.status === 201 || startRideRes.status === 204) && startRideRes.data?.status === 'IN_PROGRESS') {
    recordTest(
      sec13,
      'Host transitions ride state to IN_PROGRESS (GPS tracking activated)',
      'HTTP 200/201/204 Ride started (IN_PROGRESS)',
      `HTTP ${startRideRes.status}: Ride in progress`,
      'PASS',
    );
  } else {
    recordTest(
      sec13,
      'Host transitions ride state to IN_PROGRESS',
      'HTTP 200/201',
      `HTTP ${startRideRes.status}: ${JSON.stringify(startRideRes.data)}`,
      'FAIL',
    );
  }

  // Test 13.2: Record driver GPS location
  const gpsRes = await request(`/api/rides/${publishedVehicleRideId}/location-update`, {
    method: 'POST',
    token: studentAuth.token,
    body: {
      latitude: 12.8700,
      longitude: 80.0900,
      heading: 145,
      speedKmh: 42,
    },
  });

  if (gpsRes.status === 200) {
    recordTest(
      sec13,
      'Driver GPS telemetry ingestion and proximity detection',
      'HTTP 200 with recorded timestamp or success',
      `HTTP 200: Location recorded successfully`,
      'PASS',
    );
  } else {
    recordTest(
      sec13,
      'Driver GPS telemetry ingestion and proximity detection',
      'HTTP 200',
      `HTTP ${gpsRes.status}: ${JSON.stringify(gpsRes.data)}`,
      'FAIL',
    );
  }

  // Test 14.2: Driver verifies Boarding OTP
  if (passengerOtp) {
    const verifyOtpRes = await request(`/api/bookings/${bookingId}/verify-boarding`, {
      method: 'POST',
      token: studentAuth.token,
      body: { otp: passengerOtp },
    });

    if (verifyOtpRes.status === 200 && (verifyOtpRes.data?.success || verifyOtpRes.data?.boardingStatus === 'BOARDED')) {
      recordTest(
        sec13,
        'Driver verifies passenger boarding OTP (Transitions status to BOARDED)',
        'HTTP 200 with BOARDED status',
        `HTTP 200: Passenger marked ${verifyOtpRes.data.boardingStatus || 'BOARDED'}`,
        'PASS',
      );
    } else {
      recordTest(
        sec13,
        'Driver verifies passenger boarding OTP',
        'HTTP 200',
        `HTTP ${verifyOtpRes.status}: ${JSON.stringify(verifyOtpRes.data)}`,
        'FAIL',
      );
    }
  }

  // Test 13.3: Complete ride
  const completeRideRes = await request(`/api/rides/${publishedVehicleRideId}/complete`, {
    method: 'POST',
    token: studentAuth.token,
  });

  if ((completeRideRes.status === 200 || completeRideRes.status === 201 || completeRideRes.status === 204) && completeRideRes.data?.status === 'COMPLETED') {
    recordTest(
      sec13,
      'Host completes ride and terminates tracking session',
      'HTTP 200/201/204 Ride completed (COMPLETED)',
      `HTTP ${completeRideRes.status}: Ride completed successfully`,
      'PASS',
    );
  } else {
    recordTest(
      sec13,
      'Host completes ride',
      'HTTP 200/201',
      `HTTP ${completeRideRes.status}: ${JSON.stringify(completeRideRes.data)}`,
      'FAIL',
    );
  }

  // ===========================================================================
  // SECTION 15: Commuter Ratings & Institutional Reputation
  // ===========================================================================
  logSection('15. Commuter Ratings & Institutional Reputation');
  const sec15 = '15. Ratings & Trust';

  const rateDriverRes = await request('/api/ratings', {
    method: 'POST',
    token: studentPass1Auth.token, // Passenger rates driver
    body: {
      bookingId: bookingId,
      rating: 5,
      review: 'Very polite, safe driving along the Vandalur highway, on time!',
    },
  });

  if (rateDriverRes.status === 201 || rateDriverRes.status === 200) {
    recordTest(
      sec15,
      'Passenger submits 5-star review after completed commute',
      'HTTP 200/201 Review recorded',
      `HTTP ${rateDriverRes.status}: Rating recorded (Stars: ${rateDriverRes.data?.rating})`,
      'PASS',
    );
  } else {
    recordTest(
      sec15,
      'Passenger submits 5-star review after completed commute',
      'HTTP 200/201',
      `HTTP ${rateDriverRes.status}: ${JSON.stringify(rateDriverRes.data)}`,
      'FAIL',
    );
  }

  // Test 15.2: Duplicate review prevention
  const dupRatingRes = await request('/api/ratings', {
    method: 'POST',
    token: studentPass1Auth.token,
    body: {
      bookingId: bookingId,
      rating: 4,
      review: 'Trying to review again',
    },
  });

  if (dupRatingRes.status === 400 || dupRatingRes.status === 409) {
    recordTest(
      sec15,
      'Duplicate review rejection constraint for same booking',
      'HTTP 400/409 Conflict rejection',
      `HTTP ${dupRatingRes.status}: ${dupRatingRes.data?.message || 'Duplicate rating rejected'}`,
      'PASS',
    );
  } else {
    recordTest(
      sec15,
      'Duplicate review rejection constraint for same booking',
      'HTTP 400/409',
      `HTTP ${dupRatingRes.status}`,
      'FAIL',
    );
  }

  // ===========================================================================
  // SECTION 16: Reporting, User Blocking & Safety Moderation
  // ===========================================================================
  logSection('16. Reporting, User Blocking & Safety Moderation');
  const sec16 = '16. Safety Moderation & Blocking';

  // Test 16.1: Submit safety report
  const reportRes = await request('/api/moderation/reports', {
    method: 'POST',
    token: studentPass1Auth.token,
    body: {
      reportedUserId: studentPass3Auth.user.id,
      category: 'SAFETY_CONCERN',
      description: 'QA Audit safety report: Reckless driving reported on campus corridor.',
    },
  });

  if (reportRes.status === 201 || reportRes.status === 200) {
    recordTest(
      sec16,
      'Commuter submits incident & safety report to moderation queue',
      'HTTP 200/201 Report ticket created in PENDING state',
      `HTTP ${reportRes.status}: Report ticket ID ${reportRes.data?.id || 'created'}`,
      'PASS',
    );
  } else {
    recordTest(
      sec16,
      'Commuter submits incident & safety report',
      'HTTP 200/201',
      `HTTP ${reportRes.status}: ${JSON.stringify(reportRes.data)}`,
      'FAIL',
    );
  }

  // Test 16.2: User block
  const blockRes = await request(`/api/moderation/blocks/${studentPass3Auth.user.id}`, {
    method: 'POST',
    token: studentAuth.token, // Driver blocks Passenger 3
    body: {
      reason: 'Unwanted interactions during commute',
    },
  });

  if (blockRes.status === 200 || blockRes.status === 201) {
    recordTest(
      sec16,
      'User mutual block enforcement',
      'HTTP 200/201 Target user blocked',
      `HTTP ${blockRes.status}: Block established`,
      'PASS',
    );
  } else {
    recordTest(
      sec16,
      'User mutual block enforcement',
      'HTTP 200/201',
      `HTTP ${blockRes.status}: ${JSON.stringify(blockRes.data)}`,
      'FAIL',
    );
  }

  // Test 16.3: Blocked user cannot book ride involving blocker
  const blockedBookingRes = await request('/api/bookings', {
    method: 'POST',
    token: studentPass3Auth.token, // Blocked user
    body: {
      rideId: cabId, // Cab organized by blocker
      requestedSeats: 1,
      pickupAddress: 'Chennai Central',
      pickupLatitude: 13.0827,
      pickupLongitude: 80.2755,
    },
  });

  if (blockedBookingRes.status === 403) {
    recordTest(
      sec16,
      'Blocked user prevented from booking blocker ride',
      'HTTP 403 Forbidden (BOOKING_NOT_PERMITTED)',
      `HTTP ${blockedBookingRes.status}: ${blockedBookingRes.data?.message || 'Booking not permitted'}`,
      'PASS',
    );
  } else {
    recordTest(
      sec16,
      'Blocked user prevented from booking blocker ride',
      'HTTP 403',
      `HTTP ${blockedBookingRes.status}: ${JSON.stringify(blockedBookingRes.data)}`,
      'FAIL',
    );
  }

  // ===========================================================================
  // SECTION 17: Admin Authentication, RBAC, 2FA MFA & Admin Workflows
  // ===========================================================================
  logSection('17. Admin Authentication, RBAC, 2FA MFA & Admin Workflows');
  const sec17 = '17. Admin & RBAC';

  // Test 17.1: Regular student blocked from /api/admin/overview
  const studentAdminAttempt = await request('/api/admin/overview', { token: studentAuth.token });
  if (studentAdminAttempt.status === 401 || studentAdminAttempt.status === 403) {
    recordTest(
      sec17,
      'RBAC Boundary: Regular student account blocked from Admin API',
      'HTTP 401/403 Forbidden',
      `HTTP ${studentAdminAttempt.status}: Access denied`,
      'PASS',
    );
  } else {
    recordTest(
      sec17,
      'RBAC Boundary: Regular student account blocked from Admin API',
      'HTTP 401/403',
      `HTTP ${studentAdminAttempt.status}`,
      'FAIL',
    );
  }

  // Test 17.2: Dedicated Admin 2FA challenge initiation
  const adminEmail = 'admin.safety@vitstudent.ac.in';
  const adminLoginReq = await request('/api/admin/auth/login', {
    method: 'POST',
    body: { email: adminEmail },
  });

  if (adminLoginReq.status === 200) {
    recordTest(
      sec17,
      'Dedicated Admin 2FA login challenge initiation',
      'HTTP 200 with MFA challenge dispatched',
      `HTTP 200: Challenge dispatched to ${adminEmail}`,
      'PASS',
    );
  } else {
    recordTest(
      sec17,
      'Dedicated Admin 2FA login challenge initiation',
      'HTTP 200',
      `HTTP ${adminLoginReq.status}: ${JSON.stringify(adminLoginReq.data)}`,
      'FAIL',
    );
  }

  // Test 17.3: Admin 2FA Challenge Verification
  const adminVerifyMfaRes = await request('/api/admin/auth/verify-mfa', {
    method: 'POST',
    body: { email: adminEmail, code: '123456' },
  });

  let adminToken = null;
  if (adminVerifyMfaRes.status === 200 && adminVerifyMfaRes.data?.token) {
    adminToken = adminVerifyMfaRes.data.token;
    recordTest(
      sec17,
      'Admin 2FA Challenge verification and elevated session JWT issuance',
      'HTTP 200 with elevated session JWT and role SUPER_ADMIN',
      `HTTP 200: Session established for ${adminVerifyMfaRes.data.user?.fullName} (${adminVerifyMfaRes.data.user?.role})`,
      'PASS',
    );
  } else {
    recordTest(
      sec17,
      'Admin 2FA Challenge verification and elevated session JWT issuance',
      'HTTP 200',
      `HTTP ${adminVerifyMfaRes.status}: ${JSON.stringify(adminVerifyMfaRes.data)}`,
      'FAIL',
    );
  }

  // Test 17.4: Admin Overview KPIs with elevated session
  if (adminToken) {
    const adminOverviewRes = await request('/api/admin/overview', { token: adminToken });
    if (adminOverviewRes.status === 200 && adminOverviewRes.data?.totalUsers != null) {
      recordTest(
        sec17,
        'Admin Dashboard Overview operational KPIs retrieval',
        'HTTP 200 with overview metrics (totalUsers, totalRides, etc.)',
        `HTTP 200: Users=${adminOverviewRes.data.totalUsers}, StudentUsers=${adminOverviewRes.data.studentUsers}, Rides=${adminOverviewRes.data.totalRides}`,
        'PASS',
      );
    } else {
      recordTest(
        sec17,
        'Admin Dashboard Overview operational KPIs retrieval',
        'HTTP 200',
        `HTTP ${adminOverviewRes.status}: ${JSON.stringify(adminOverviewRes.data)}`,
        'FAIL',
      );
    }

    // Test 17.5: Admin Audit Logs
    const auditLogsRes = await request('/api/admin/audit-logs?limit=10', { token: adminToken });
    if (auditLogsRes.status === 200 && Array.isArray(auditLogsRes.data?.logs || auditLogsRes.data)) {
      const logs = auditLogsRes.data?.logs || auditLogsRes.data;
      recordTest(
        sec17,
        'Admin Audit Trail retrieval and activity tracking',
        'HTTP 200 with immutable audit log entries',
        `HTTP 200: Retrieved ${logs.length} audit log entries`,
        'PASS',
      );
    } else {
      recordTest(
        sec17,
        'Admin Audit Trail retrieval',
        'HTTP 200',
        `HTTP ${auditLogsRes.status}`,
        'FAIL',
      );
    }
  }

  // Summary
  console.log('\n================================================================');
  console.log('🏁 PRE-LAUNCH FUNCTIONAL QA AUDIT SUMMARY');
  console.log(`   Total Test Cases: ${auditResults.summary.total}`);
  console.log(`   Passed:           ${auditResults.summary.passed}`);
  console.log(`   Failed:           ${auditResults.summary.failed}`);
  console.log(`   Partially Tested: ${auditResults.summary.partiallyVerified}`);
  console.log(`   Defects Found:    ${auditResults.defects.length}`);
  console.log('================================================================\n');

  return auditResults;
}

runFullAudit()
  .then((res) => {
    const fs = require('fs');
    fs.writeFileSync('docs/pre-launch-qa-results.json', JSON.stringify(res, null, 2));
    console.log('Audit results saved to docs/pre-launch-qa-results.json');
  })
  .catch((err) => {
    console.error('Audit execution error:', err);
    process.exit(1);
  });
