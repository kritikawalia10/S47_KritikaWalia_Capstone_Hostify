const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const { after, before, test } = require('node:test');

let serverProcess;
let baseUrl;
let hostToken;
let guestToken;
let processOutput = '';

const getAvailablePort = () => new Promise((resolve, reject) => {
  const listener = net.createServer();
  listener.once('error', reject);
  listener.listen(0, '127.0.0.1', () => {
    const { port } = listener.address();
    listener.close(error => error ? reject(error) : resolve(port));
  });
});

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

const getFutureDate = () => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};

const bookingRequestBody = (hostelId, overrides = {}) => ({
  hostelId,
  phone: '+919876543210',
  moveInDate: getFutureDate(),
  durationMonths: 3,
  occupants: 1,
  message: '',
  requestAcknowledged: true,
  ...overrides
});

const request = async (endpoint, { method = 'GET', token, body, origin } = {}) => {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (origin) headers.Origin = origin;

  const response = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { response, data };
};

before(async () => {
  const port = await getAvailablePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverProcess = spawn(process.execPath, ['index.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(port),
      URL: '',
      JWT_SECRET: 'hostify-test-secret',
      DATABASE_FALLBACK: 'memory',
      CORS_ORIGINS: 'http://allowed.example',
      GEMINI_API_KEY: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  serverProcess.stdout.on('data', chunk => { processOutput += chunk.toString(); });
  serverProcess.stderr.on('data', chunk => { processOutput += chunk.toString(); });
  serverProcess.on('error', error => { processOutput += `Unable to spawn server: ${error.message}`; });

  let ready = false;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (serverProcess.exitCode !== null) break;
    try {
      const response = await fetch(`${baseUrl}/`);
      if (response.ok) {
        ready = true;
        break;
      }
      processOutput += `Readiness request returned ${response.status}\n`;
    } catch {
      // The server may still be initializing its selected storage mode.
    }
    await sleep(50);
  }
  assert.ok(ready, `Server did not become ready.\n${processOutput}`);

  const hostLogin = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'owner@hostify.com', password: 'password123' }
  });
  const guestLogin = await request('/api/auth/login', {
    method: 'POST',
    body: { email: 'user@hostify.com', password: 'password123' }
  });
  assert.equal(hostLogin.response.status, 200);
  assert.equal(guestLogin.response.status, 200);
  hostToken = hostLogin.data.token;
  guestToken = guestLogin.data.token;
});

after(async () => {
  if (!serverProcess || serverProcess.exitCode !== null) return;
  await new Promise(resolve => {
    serverProcess.once('exit', resolve);
    serverProcess.kill();
  });
});

test('validates requests, enforces roles, and restricts CORS', async t => {
  await t.test('rejects unauthenticated and wrong-role requests', async () => {
    const unauthenticated = await request('/api/hostels/my-listings');
    assert.equal(unauthenticated.response.status, 401);

    const guestHostList = await request('/api/hostels/my-listings', { token: guestToken });
    assert.equal(guestHostList.response.status, 403);

    const hostGuestBookings = await request('/api/bookings/my-bookings', { token: hostToken });
    assert.equal(hostGuestBookings.response.status, 403);

    const guestCreate = await request('/api/hostels', {
      method: 'POST',
      token: guestToken,
      body: { hostelName: 'No permission', roomsAvail: 1, roomType: 'Single', price: 0 }
    });
    assert.equal(guestCreate.response.status, 403);
  });

  await t.test('rejects malformed credentials, ids, and listing data', async () => {
    const missingPassword = await request('/api/auth/register', {
      method: 'POST',
      body: { email: 'guest@example.com' }
    });
    assert.equal(missingPassword.response.status, 400);

    const invalidRole = await request('/api/auth/register', {
      method: 'POST',
      body: { email: 'guest@example.com', password: 'password123', role: 'admin' }
    });
    assert.equal(invalidRole.response.status, 400);

    const missingLoginPassword = await request('/api/auth/login', {
      method: 'POST',
      body: { email: 'guest@example.com' }
    });
    assert.equal(missingLoginPassword.response.status, 400);

    const invalidId = await request('/api/hostels/not-an-object-id');
    assert.equal(invalidId.response.status, 400);

    const negativeRoomUpdate = await request('/api/hostels/100000000000000000000001', {
      method: 'PUT',
      token: hostToken,
      body: { roomsAvail: -1 }
    });
    assert.equal(negativeRoomUpdate.response.status, 400);

    const negativeRooms = await request('/api/hostels', {
      method: 'POST',
      token: hostToken,
      body: { hostelName: 'Bad rooms', roomsAvail: -1, roomType: 'Single', price: 0 }
    });
    assert.equal(negativeRooms.response.status, 400);

    const negativePrice = await request('/api/hostels', {
      method: 'POST',
      token: hostToken,
      body: { hostelName: 'Bad price', roomsAvail: 1, roomType: 'Single', price: -1 }
    });
    assert.equal(negativePrice.response.status, 400);

    const stringPrice = await request('/api/hostels', {
      method: 'POST',
      token: hostToken,
      body: { hostelName: 'String price', roomsAvail: 1, roomType: 'Single', price: '10' }
    });
    assert.equal(stringPrice.response.status, 400);

    const forgedOwner = await request('/api/hostels', {
      method: 'POST',
      token: hostToken,
      body: {
        hostelName: 'Forged owner',
        roomsAvail: 1,
        roomType: 'Single',
        price: 10,
        ownerId: '000000000000000000000002'
      }
    });
    assert.equal(forgedOwner.response.status, 400);

    const invalidBookingId = await request('/api/bookings/not-an-object-id', {
      method: 'PUT',
      token: hostToken,
      body: { status: 'Confirmed' }
    });
    assert.equal(invalidBookingId.response.status, 400);

    const forgedGuest = await request('/api/bookings', {
      method: 'POST',
      token: guestToken,
      body: {
        hostelId: '100000000000000000000001',
        userId: '000000000000000000000001'
      }
    });
    assert.equal(forgedGuest.response.status, 400);

    const missingBookingDetails = await request('/api/bookings', {
      method: 'POST',
      token: guestToken,
      body: { hostelId: '100000000000000000000001' }
    });
    assert.equal(missingBookingDetails.response.status, 400);

    const invalidPhone = await request('/api/bookings', {
      method: 'POST',
      token: guestToken,
      body: bookingRequestBody('100000000000000000000001', { phone: 'not-a-phone' })
    });
    assert.equal(invalidPhone.response.status, 400);

    const pastMoveInDate = await request('/api/bookings', {
      method: 'POST',
      token: guestToken,
      body: bookingRequestBody('100000000000000000000001', { moveInDate: '2000-01-01' })
    });
    assert.equal(pastMoveInDate.response.status, 400);

    const tooManySingleRoomOccupants = await request('/api/bookings', {
      method: 'POST',
      token: guestToken,
      body: bookingRequestBody('100000000000000000000001', { occupants: 2 })
    });
    assert.equal(tooManySingleRoomOccupants.response.status, 400);

    const missingAcknowledgement = await request('/api/bookings', {
      method: 'POST',
      token: guestToken,
      body: bookingRequestBody('100000000000000000000001', { requestAcknowledged: false })
    });
    assert.equal(missingAcknowledgement.response.status, 400);
  });

  await t.test('allows configured origins and omits CORS access for other origins', async () => {
    const allowed = await request('/', { origin: 'http://allowed.example' });
    assert.equal(allowed.response.headers.get('access-control-allow-origin'), 'http://allowed.example');

    const blocked = await request('/', { origin: 'https://unlisted.example' });
    assert.equal(blocked.response.headers.get('access-control-allow-origin'), null);
  });
});

test('validates and rate-limits AI chat without exposing upstream details', async () => {
  const tooLong = await request('/api/ai/chat', {
    method: 'POST',
    body: { message: 'x'.repeat(2001) }
  });
  assert.equal(tooLong.response.status, 400);

  let sawRateLimit = false;
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const result = await request('/api/ai/chat', {
      method: 'POST',
      body: { message: 'recommend a room' }
    });
    if (result.response.status === 429) {
      sawRateLimit = true;
      assert.equal(typeof result.data.message, 'string');
    } else {
      assert.equal(result.response.status, 200);
      assert.equal(typeof result.data.reply, 'string');
    }
  }
  assert.equal(sawRateLimit, true);
});

test('booking confirmations are single-use and safe under concurrent requests', async () => {
  const listingResponse = await request('/api/hostels', {
    method: 'POST',
    token: hostToken,
    body: {
      hostelName: 'Concurrency test listing',
      roomsAvail: 1,
      roomType: 'Single',
      price: 0
    }
  });
  assert.equal(listingResponse.response.status, 201);
  const hostelId = listingResponse.data.hostel._id;

  const bookings = await Promise.all([0, 1].map(() => request('/api/bookings', {
    method: 'POST',
    token: guestToken,
    body: bookingRequestBody(hostelId, { message: 'Arriving in the afternoon.' })
  })));
  assert.ok(bookings.every(result => result.response.status === 201));
  assert.equal(bookings[0].data.booking.guestPhone, '+919876543210');
  assert.equal(bookings[0].data.booking.durationMonths, 3);
  assert.equal(bookings[0].data.booking.occupants, 1);
  assert.equal(bookings[0].data.booking.message, 'Arriving in the afternoon.');

  const hostBookings = await request('/api/bookings/owner-bookings', { token: hostToken });
  assert.equal(hostBookings.response.status, 200);
  assert.ok(hostBookings.data.some(booking => (
    booking.hostelId?._id === hostelId && booking.guestPhone === '+919876543210'
  )));

  const confirmations = await Promise.all(bookings.map(result => request(
    `/api/bookings/${result.data.booking._id}`,
    { method: 'PUT', token: hostToken, body: { status: 'Confirmed' } }
  )));
  assert.deepEqual(
    confirmations.map(result => result.response.status).sort(),
    [200, 409]
  );

  const successfulIndex = confirmations.findIndex(result => result.response.status === 200);
  const unsuccessfulIndex = 1 - successfulIndex;
  assert.equal(confirmations[successfulIndex].data.booking.status, 'Confirmed');

  const repeated = await request(
    `/api/bookings/${bookings[successfulIndex].data.booking._id}`,
    { method: 'PUT', token: hostToken, body: { status: 'Confirmed' } }
  );
  assert.equal(repeated.response.status, 409);

  const listingAfterConfirmation = await request(`/api/hostels/${hostelId}`);
  assert.equal(listingAfterConfirmation.response.status, 200);
  assert.equal(listingAfterConfirmation.data.roomsAvail, 0);

  const rejectPending = await request(
    `/api/bookings/${bookings[unsuccessfulIndex].data.booking._id}`,
    { method: 'PUT', token: hostToken, body: { status: 'Rejected' } }
  );
  assert.equal(rejectPending.response.status, 200);
  assert.equal(rejectPending.data.booking.status, 'Rejected');
});
