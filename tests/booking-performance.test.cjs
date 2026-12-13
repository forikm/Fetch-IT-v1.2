/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const ts = require('typescript');

function load(file, dependencies) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, Date, console, setTimeout, Buffer, require(name) {
    if (name.endsWith('booking-telemetry')) return { timeBooking: (_, work) => work(), withBookingTelemetry: (_, work) => work };
    if (Object.hasOwn(dependencies, name)) return dependencies[name];
    throw Error(`Unexpected dependency ${name}`);
  } });
  return exports;
}
class CustomerError extends Error { constructor(message, status, code) { super(message); this.status = status; this.code = code; } }
const payload = { type: 'DELIVERY', pickup: { lat: 16.02, lng: 120.23, label: 'Pickup' },
  dropoff: { lat: 16.04, lng: 120.33, label: 'Drop-off' }, vehicleClass: 'MOTORCYCLE', cargoWeightKg: 2 };
const settings = { automatchingEnabled: true, commissionPercent: 15, deliveryEnabled: true, rideEnabled: true, vehicles: ['MOTORCYCLE'] };

function routeFixture(session = { uid: 'customer', role: 'CUSTOMER', name: 'Customer' }) {
  const calls = [];
  let releaseSettings;
  const config = new Promise(resolve => { releaseSettings = () => resolve({ settings }); });
  const route = load('src/app/api/bookings/route.ts', {
    '@/lib/customer-booking-pickup': {},
    'next/server': { NextResponse: Response }, '@/lib/matching-policy': {}, '@/lib/db-data': { bookingView: b => b },
    '@/lib/customer-access': { CustomerError, customerErrorResponse: e => Response.json({ error: e.message }, { status: e.status }) },
    '@/lib/request-guard': { withRequestLog: (_, handler) => handler, limitRequests: async () => {}, safeErrorCode: () => 'TEST', RateLimitError: class extends Error {} },
    '@/lib/dispatch': {}, '@/lib/db': { db: { user: { findUnique: () => { throw Error('Account already checked by getSession'); } } } },
    '@/lib/session': { getSession: async () => session },
    '@/lib/constants': { isBookingVehicle: () => true, VEHICLES: { MOTORCYCLE: { capacityKg: 20 } }, PASSENGER_CAPACITY: { MOTORCYCLE: 1 } },
    '@/lib/road-quote': { confirmedRoadQuote: async () => ({ distanceKm: 10, surgeMultiplier: 1, fare: { baseFare: 50, totalFare: 100, currency: 'PHP' }, etaMinutes: 20 }) },
    '@/lib/road-routing': { RoutingError: class extends Error {} }, '@/lib/ticket': { omitTicket: b => b },
    '@/lib/booking-create': {
      bookingAttemptId: () => 'attempt', findBookingAttempt: async () => { calls.push('retry lookup'); return null; },
      createBookingWithRetry: async (_db, _type, data, _body, config) => { assert.equal(config, settings); calls.push('create'); return { ...data, id: 'attempt' }; },
    },
    '@/lib/payment-policy': { PAYMENT_METHOD_LABEL: { CASH: 'Cash' }, isDemoPayment: () => false },
    '@/lib/online-checkout': {}, '@/lib/pickup-schedule': { parsePickupSchedule: () => null },
    '@/lib/platform-settings': { platformSettings: () => { calls.push('settings'); return config; } },
    '@/lib/service-area': { bookingServiceAreaError: () => null }, '@/lib/push-delivery': { schedulePushDelivery: () => {} },
  });
  return { calls, releaseSettings, submit: () => route.POST(new Request('https://fixture.invalid/api/bookings', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(payload),
  })) };
}

test('settings and retry lookup overlap; confirmation does not reload the authenticated account', async () => {
  const f = routeFixture();
  const response = f.submit();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.calls, ['settings', 'retry lookup']);
  f.releaseSettings();
  assert.equal((await response).status, 200);
  assert.deepEqual(f.calls, ['settings', 'retry lookup', 'create']);
});

test('unauthenticated and non-customer sessions cannot start booking work', async () => {
  for (const [session, status] of [[null, 401], [{ uid: 'rider', role: 'RIDER' }, 403]]) {
    const f = routeFixture(session);
    assert.equal((await f.submit()).status, status);
    assert.deepEqual(f.calls, []);
  }
});

test('an attempt status lookup scopes read-only recovery to the signed-in customer', async () => {
  const key = crypto.randomUUID();
  const reads = [];
  let booking = { id: 'attempt', ticketId: 'rider-only' };
  let draft = null;
  const route = load('src/app/api/bookings/status/route.ts', {
    '@/lib/customer-booking-pickup': {},
    'next/server': { NextResponse: Response }, '@/lib/matching-policy': {}, '@/lib/db-data': { bookingView: value => value },
    '@/lib/customer-access': { requireCustomer: () => ({ uid: 'customer' }), customerErrorResponse: error => { throw error; } },
    '@/lib/db': { db: {
      booking: { findUnique: ({ where }) => { reads.push(where); return booking; } },
      checkoutDraft: { findUnique: ({ where }) => { reads.push(where); return draft; } },
    } },
    '@/lib/booking-status-query': {},
    '@/lib/dispatch': { expireRiderOffers() { throw Error('Recovery must not mutate bookings'); } },
    '@/lib/job-expiry': {},
    '@/lib/booking-create': { bookingAttemptId: (customer, value) => {
      assert.equal(customer, 'customer'); assert.equal(value, key); return 'attempt';
    } },
    '@/lib/ticket': { omitTicket: ({ ticketId, ...rest }) => rest },
  });
  const request = new Request('https://fixture.invalid/api/bookings/status', { headers: { 'Idempotency-Key': key } });
  const found = await route.GET(request);
  assert.deepEqual(await found.json(), { booking: { id: 'attempt' } });
  assert.equal(found.headers.get('Cache-Control'), 'private, no-store');
  booking = null;
  draft = { expiresAt: new Date(Date.now() + 60000), checkouts: [{ id: 'checkout1' }] };
  assert.deepEqual(await (await route.GET(request)).json(), { checkoutUrl: '/checkout/checkout1' });
  draft = null;
  assert.deepEqual(await (await route.GET(request)).json(), { pending: true });
  assert.equal(reads.length, 5);
  for (const where of reads) assert.deepEqual({ ...where }, { id: 'attempt', customerId: 'customer' });
});

function createFixture({ loseResponse = false, failOutbox = false, pendingRating = false, pauseActive = false, activeRide = null, openCheckout = false } = {}) {
  let committed = null, staged = null;
  const calls = [];
  const tx = {
    booking: { findFirst: async ({ where }) => {
      assert.equal(where.customerId, 'customer');
      if (where.type === 'RIDE') {
        assert(where.NOT.status.in.includes('PENDING'));
        return where.status.in.includes(activeRide) ? { id: 'current-ride' } : null;
      }
      assert.equal(where.status, 'DELIVERED');
      assert.equal(where.review.is, null);
      return pendingRating ? { id: 'previous-booking' } : null;
    }, create: async ({ data }) => {
      calls.push('booking');
      staged = { ...data, id: data.id, scheduledAt: data.scheduledAt ? new Date(data.scheduledAt) : null,
        passengers: 1, cargoNotes: null };
      return staged;
    } },
    demoCheckout: { findFirst: async ({ where }) => {
      assert.equal(where.draft.customerId, 'customer');
      assert.equal(where.draft.bookingData.equals, 'RIDE');
      assert.equal(where.xenditTestSession.is.sessionId.not, null);
      return openCheckout ? { id: 'current-checkout' } : null;
    } },
    platformConfig: { findUnique: () => { throw Error('Settings must not be reloaded under the ticket lock'); } },
  };
  const db = {
    $transaction: async fn => {
      try { const result = await fn(tx); committed = staged; calls.push('commit'); return result; }
      catch (error) { staged = null; calls.push('rollback'); throw error; }
    },
    booking: {
      findUnique: async () => committed,
      findUniqueOrThrow: async () => { calls.push('detail read'); if (loseResponse) throw Error('Lost response'); return committed; },
    },
  };
  const helper = load('src/lib/booking-create.ts', {
    './matching-policy': { dispatchSelect: {} }, './rider-push-tasks': { queueRiderPushTask: async () => { calls.push('outbox'); if (failOutbox) throw Error('Outbox unavailable'); } },
    'node:crypto': crypto, './ticket': { generateTicketId: async () => { calls.push('ticket'); return 'D0001'; } },
    './fare': { generateRefCode: () => 'FIT-TEST' }, './db-data': { riderSelect: {} },
    './customer-access': { CustomerError }, './pickup-schedule': { parsePickupSchedule: value => value ? new Date(value) : null },
    './booking-rating': load('src/lib/booking-rating.ts', { './customer-access': { CustomerError } }),
    './booking-rewards': {}, './payment-policy': {},
    './active-passenger-ride': load('src/lib/active-passenger-ride.ts', {
      './booking-status-query': load('src/lib/booking-status-query.ts'),
      './customer-access': { CustomerError },
      './job-expiry': load('src/lib/job-expiry.ts'),
    }),
    './customer-cancellation': {
      lockCustomerBookingPolicy: async transaction => assert.equal(transaction, tx),
      requireCustomerBookingsOpen: async (transaction, id) => {
        assert.equal(transaction, tx);
        assert.equal(id, 'customer');
        if (pauseActive) throw new CustomerError('New bookings are paused.', 423, 'CUSTOMER_BOOKINGS_PAUSED');
      },
    },
  });
  async function create(enabled, scheduledAt = null, type = 'DELIVERY') {
    const body = { ...payload, type, scheduledAt };
    const data = { id: 'attempt', type, customerId: 'customer', paymentMethod: 'CASH', vehicleClass: payload.vehicleClass,
      pickupLabel: 'Pickup', pickupLat: 16.02, pickupLng: 120.23, dropoffLabel: 'Drop-off', dropoffLat: 16.04, dropoffLng: 120.33,
      cargoWeightKg: type === 'RIDE' ? 0 : 2, scheduledAt, status: 'PENDING' };
    return helper.createBookingWithRetry(db, type, data, body, { automatchingEnabled: enabled });
  }
  return { create, calls, committed: () => committed };
}

test('a completed unrated booking blocks a new cash booking before any writes', async () => {
  const f = createFixture({ pendingRating: true });
  await assert.rejects(f.create(true), error => error.code === 'RATING_REQUIRED' && error.status === 409);
  assert.deepEqual(f.calls, ['rollback']);
  assert.equal(f.committed(), null);
});

test('the customer pause blocks new cash rides and deliveries before any booking writes', async () => {
  for (const type of ['RIDE', 'DELIVERY']) {
    const f = createFixture({ pauseActive: true });
    await assert.rejects(f.create(true, null, type), { status: 423, code: 'CUSTOMER_BOOKINGS_PAUSED' });
    assert.deepEqual(f.calls, ['rollback']);
    assert.equal(f.committed(), null);
  }
});

test('an active ride blocks cash rides at every active stage while still allowing a delivery', async () => {
  for (const activeRide of ['PENDING', 'MATCHED', 'ACCEPTED', 'PICKED_UP', 'IN_TRANSIT']) {
    const f = createFixture({ activeRide });
    await assert.rejects(f.create(true, null, 'RIDE'), { status: 409, code: 'ACTIVE_PASSENGER_RIDE' });
    assert.deepEqual(f.calls, ['rollback']);
    assert.equal(f.committed(), null);
    assert.equal((await f.create(true, null, 'DELIVERY')).type, 'DELIVERY');
  }
});

test('terminal rides release the slot and a pending online ride checkout holds it', async () => {
  for (const activeRide of ['CANCELLED', 'DELIVERED']) {
    assert.equal((await createFixture({ activeRide }).create(true, null, 'RIDE')).type, 'RIDE');
  }
  const f = createFixture({ openCheckout: true });
  await assert.rejects(f.create(true, null, 'RIDE'), { status: 409, code: 'RIDE_CHECKOUT_PENDING' });
  assert.equal((await f.create(true, null, 'DELIVERY')).type, 'DELIVERY');
});

test('ride and delivery dispatch is durable with the booking and respects matching availability', async () => {
  for (const type of ['RIDE', 'DELIVERY']) for (const enabled of [true, false]) {
    const f = createFixture();
    const before = Date.now();
    const booking = await f.create(enabled, null, type);
    assert.equal(booking.dispatch.create.phase, enabled ? 'SEARCHING' : 'OPEN');
    assert(booking.dispatch.create.nextAt.getTime() >= before);
    assert.deepEqual(f.calls, ['ticket', 'booking', 'outbox', 'commit', 'detail read']);
  }
});

test('future pickups keep matching scheduled for their pickup time', async () => {
  const f = createFixture();
  const scheduledAt = new Date(Date.now() + 86400000).toISOString();
  assert.equal((await f.create(true, scheduledAt)).dispatch.create.nextAt.toISOString(), scheduledAt);
});

test('a lost detail response recovers the committed booking without another write', async () => {
  const f = createFixture({ loseResponse: true });
  const booking = await f.create(true);
  assert.equal(booking.id, 'attempt');
  assert.equal(f.calls.filter(call => call === 'booking').length, 1);
});

test('outbox failure rolls the booking and dispatch back together', async () => {
  const f = createFixture({ failOutbox: true });
  await assert.rejects(f.create(true), /Outbox unavailable/);
  assert.equal(f.committed(), null);
  assert(!f.calls.includes('commit'));
});

test('focused status reads show matching and acceptance without waiting on dispatch maintenance', async () => {
  const deferred = [];
  let status = 'MATCHED';
  let assignmentExpiresAt = new Date(Date.now() + 60000);
  let dispatch = null;
  let select;
  const route = load('src/app/api/bookings/status/route.ts', {
    'next/server': { NextResponse: Response, after: run => deferred.push(run) },
    '@/lib/customer-booking-pickup': { bookingWithPickupStage: booking => booking },
    '@/lib/matching-policy': {}, '@/lib/db-data': { bookingView: value => value },
    '@/lib/customer-access': { requireCustomer: () => ({ uid: 'customer' }), customerErrorResponse: error => { throw error; } },
    '@/lib/db': { db: { booking: { findMany: async args => {
      assert.equal(args.where.customerId, 'customer');
      assert.equal(args.where.ids[0], 'ride-1');
      select = args.select;
      return [{ id: 'ride-1', status, assignmentExpiresAt, dispatch }];
    } } } },
    '@/lib/booking-status-query': { bookingStatusWhere: (customerId, ids, onlyTracked) => {
      assert.equal(onlyTracked, true);
      return { customerId, ids };
    } },
    '@/lib/booking-create': { bookingAttemptId: () => undefined },
    '@/lib/dispatch': { expireRiderOffers: async () => {} },
    '@/lib/job-expiry': { requestHasExpired: () => false },
    '@/lib/ticket': {},
  });
  const request = new Request('https://fixture.invalid/api/bookings/status?onlyTracked=1&ids=ride-1&includeLocation=0');
  request.nextUrl = new URL(request.url);
  const matched = await route.GET(request);
  assert.equal((await matched.json()).bookings[0].status, 'MATCHED');
  assert.equal(select.liveLocation, undefined);
  assert.equal(deferred.length, 0);

  assignmentExpiresAt = new Date(Date.now() - 1000);
  assert.equal((await (await route.GET(request)).json()).bookings[0].status, 'MATCHED');
  assert.equal(deferred.length, 1);

  status = 'ACCEPTED';
  assert.equal((await (await route.GET(request)).json()).bookings[0].status, 'ACCEPTED');
  assert.equal(deferred.length, 1);

  status = 'PENDING';
  dispatch = { phase: 'SEARCHING', nextAt: new Date(Date.now() - 1000), workerUntil: null };
  const recovery = (await (await route.GET(request)).json()).bookings[0];
  assert.equal(recovery.status, 'PENDING');
  assert.deepEqual(recovery.dispatch, { phase: 'SEARCHING' });
  assert.equal(deferred.length, 2);
});
