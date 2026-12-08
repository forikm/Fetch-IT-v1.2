const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const ts = require('typescript');
const vm = require('node:vm');

const source = ts.transpileModule(readFileSync('src/app/api/bookings/[id]/route-change/route.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
class RouteChangeError extends Error {
  constructor(message, status = 409) { super(message); this.status = status; }
}
function setup({ owner = 'customer', expires = Date.now() + 120_000, canReprice = true, latestRoute = null } = {}) {
  const booking = { id: 'trip', customerId: 'customer', status: 'IN_TRANSIT', totalFare: 100, distanceKm: 5 };
  const proposal = { id: 'route', status: 'PENDING', expiresAt: new Date(expires), priorRouteId: null,
    previousFareCents: 10000, fareCents: 11500, previousDistanceKm: 5, distanceKm: 6, fareBreakdown: { totalFare: 115 } };
  const calls = [];
  const db = {
    booking: { findFirst: async () => owner === booking.customerId ? booking : null, update: async ({data}) => {
      calls.push('fare'); Object.assign(booking, data);
    } },
    bookingRouteChange: { update: async ({data}) => {
      calls.push('decision'); Object.assign(proposal, data);
    } },
  };
  const exports = {};
  const modules = {
    'next/server': { NextResponse: Response },
    '@/lib/db': { db },
    '@/lib/customer-access': { requireCustomer: async () => ({ uid: owner }), customerErrorResponse: () => Response.json({}, { status: 500 }) },
    '@/lib/request-guard': { limitRequests: async () => {}, withRequestLog: (_name, handler) => handler, RateLimitError: class extends Error {} },
    '@/lib/booking-transaction': { bookingTransaction: (_db, act) => act(db) },
    '@/lib/route-change-store': {
      RouteChangeError, lockRouteBooking: async () => booking, requireSameRouteOrigin() {},
      latestRouteChanges: async () => [proposal, latestRoute],
      canRepriceRoute: async () => canReprice,
      routeChangeState: async () => ({ latest: proposal }),
    },
    '@/lib/route-change-types': { routeChangeLeg: () => 'dropoff' },
  };
  vm.runInNewContext(source, { exports, require: name => modules[name] });
  return {
    booking, proposal, calls,
    decide: (decision, id = 'route') => exports.PATCH({
      nextUrl: { origin: 'https://test.invalid' }, json: async () => ({ id, decision }),
    }, { params: Promise.resolve({ id: booking.id }) }),
  };
}

test('only the owner can approve and the fare update happens once', async () => {
  const other = setup({ owner: 'other-customer' });
  assert.equal((await other.decide('APPROVED')).status, 404);
  assert.deepEqual(other.calls, []);
  const own = setup();
  assert.equal((await own.decide('APPROVED')).status, 200);
  assert.equal(own.booking.totalFare, 115);
  assert.equal(own.booking.distanceKm, 6);
  assert.equal(own.proposal.status, 'APPROVED');
  assert.equal((await own.decide('APPROVED')).status, 200);
  assert.deepEqual(own.calls, ['fare', 'decision']);
});

test('declining keeps the current route and fare', async () => {
  const own = setup();
  assert.equal((await own.decide('DECLINED')).status, 200);
  assert.equal(own.booking.totalFare, 100);
  assert.equal(own.proposal.status, 'DECLINED');
  assert.deepEqual(own.calls, ['decision']);
});

test('a stale, expired or payment-locked quote cannot change the fare', async () => {
  for(const scenario of [{ latestRoute: { id: 'newer' } }, { expires: Date.now() - 100 }, { canReprice: false }]) {
    const own = setup(scenario);
    assert.equal((await own.decide('APPROVED')).status, 409);
    assert.deepEqual(own.calls, []);
  }
});

test('a fare-locked booking can approve an unchanged-fare route', async () => {
  const own = setup({ canReprice: false });
  Object.assign(own.proposal, { fareCents: 10000, distanceKm: 5, fareBreakdown: null });
  assert.equal((await own.decide('APPROVED')).status, 200);
  assert.equal(own.booking.totalFare, 100);
  assert.deepEqual(own.calls, ['decision']);
});
