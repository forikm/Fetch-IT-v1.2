const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, dependencies = {}, env = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, {
    exports, Date, Buffer, process: { env },
    require(name) {
      if (name === './qa-dispatch') return require('./qa-dispatch.cjs');
      if (!Object.hasOwn(dependencies, name)) throw Error('Unexpected import ' + name);
      return dependencies[name];
    },
  });
  return exports;
}

test('the scheduled expiry skips old bookings and rechecks eligibility while locked', async () => {
  const now = new Date('2026-12-09T05:00:00.000Z');
  const cutoff = new Date('2026-12-09T04:00:00.000Z');
  const common = { type: 'RIDE', status: 'PENDING', paymentMethod: 'CASH', paymentStatus: 'UNPAID', scheduledAt: null };
  const rows = {
    old: { ...common, createdAt: new Date(cutoff.getTime() - 1) },
    boundary: { ...common, createdAt: cutoff },
    accepted: { ...common, status: 'ACCEPTED', createdAt: new Date(cutoff.getTime() + 1) },
    new: { ...common, createdAt: new Date(cutoff.getTime() + 1) },
  };
  const updated = [], pushes = [];
  const tx = {
    $queryRaw: async () => [{ id: 'locked' }],
    booking: { findUnique: async ({ where }) => rows[where.id], update: async ({ where }) => updated.push(where.id) },
    bookingLocation: { deleteMany: async () => {} }, deliveryChallenge: { deleteMany: async () => {} },
  };
  const db = { booking: { findMany: async ({ where }) => {
    assert.equal(where.createdAt.gt, cutoff);
    return Object.keys(rows).map(id => ({ id }));
  } }, $transaction: task => task(tx) };
  const { expireUnansweredRequests } = load('src/lib/dispatch.ts', {
    './job-expiry': load('src/lib/job-expiry.ts'), './matching-policy': {}, './demo-payments': { cancelDemoPayment: async () => {} },
    './rider-eligibility': {}, './payment-policy': {}, './booking-events': { recordBookingEvent: async () => {} },
    './push-delivery': { schedulePushDelivery: id => pushes.push(id) }, './platform-policy': {},
    './rider-cancellation-policy': {}, './rider-cancellation': {},
  });
  assert.equal(await expireUnansweredRequests(db, now, cutoff), 1);
  assert.deepEqual(updated, ['new']);
  assert.deepEqual(pushes, ['new']);
});

test('the maintenance endpoint requires authorization and an explicit UTC rollout timestamp', async () => {
  const db = {}, calls = [];
  const env = { CRON_SECRET: 'scheduled-test-secret' };
  const { GET } = load('src/app/api/maintenance/booking-expiry/route.ts', {
    'node:crypto': require('node:crypto'), 'next/server': { NextResponse: Response }, '@/lib/db': { db },
    '@/lib/dispatch': { expireUnansweredRequests: async (...args) => { calls.push(args); return 1; } },
  }, env);
  const run = header => GET(new Request('https://example.invalid/api/maintenance/booking-expiry', {
    headers: header ? { Authorization: header } : {},
  }));
  assert.equal((await run()).status, 401);
  const authorized = 'Bearer ' + env.CRON_SECRET;
  assert.deepEqual(await (await run(authorized)).json(), { enabled: false, expired: 0 });
  env.BOOKING_EXPIRY_FROM = '2026-12-09';
  assert.equal((await run(authorized)).status, 503);
  assert.equal(calls.length, 0);
  env.BOOKING_EXPIRY_FROM = '2026-12-09T04:00:00.000Z';
  assert.deepEqual(await (await run(authorized)).json(), { enabled: true, expired: 1 });
  assert.equal(calls[0][0], db);
  assert.equal(calls[0][2].toISOString(), env.BOOKING_EXPIRY_FROM);
});
