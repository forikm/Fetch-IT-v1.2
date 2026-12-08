import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const { NextResponse } = require("next/server");

function loadRouteModule(filename, dependencies) {
  const exports = {};
  const source = readFileSync(new URL(filename, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  runInNewContext(outputText, {
    exports,
    require(name) {
      assert.ok(Object.hasOwn(dependencies, name), `Unexpected dependency ${name}`);
      return dependencies[name];
    },
  });
  return exports;
}

test("cancelling a reassigned booking notifies the rider assigned when the row is locked", async () => {
  const customer = { uid: "customer", name: "Test customer", role: "CUSTOMER" };
  let booking = { id: "booking", customerId: customer.uid, status: "MATCHED", riderId: "previous-rider" };
  const queuedNotifications = [];
  const { recordBookingEvent } = loadRouteModule("../src/lib/booking-events.ts", {
    "./customer-notifications": { enqueueBookingNotification: async () => {} },
    "./rider-push-tasks": {
      queueRiderPushTask: async (_tx, ...notification) => queuedNotifications.push(notification),
    },
  });
  const tx = {
    $queryRaw: async () => {
      // Reassignment commits after the initial read and before cancellation acquires the lock.
      booking = { ...booking, riderId: "current-rider" };
    },
    booking: {
      updateMany: async ({ where, data }) => {
        assert.equal(where.status, booking.status);
        booking = { ...booking, ...data };
        return { count: 1 };
      },
      findUniqueOrThrow: async () => booking,
    },
    bookingEvent: { create: async ({ data }) => ({ ...data, id: "cancellation-event" }) },
    autoDispatch: { updateMany: async () => ({ count: 0 }) },
  };
  const db = {
    booking: { findUnique: async () => booking },
    $transaction: async run => run(tx),
  };
  const { POST } = loadRouteModule("../src/app/api/bookings/[id]/cancel/route.ts", {
    "next/server": { NextResponse },
    "@/lib/db": { db },
    "@/lib/booking-events": { recordBookingEvent },
    "@/lib/customer-access": {
      requireCustomer: async () => customer,
      customerErrorResponse: error => { throw error; },
    },
    "@/lib/db-data": { bookingView: row => row },
    "@/lib/demo-payments": { cancelDemoPayment: async () => {} },
    "@/lib/customer-cancellation": {
      customerCancellationPolicy: () => { throw Error("Unaccepted bookings do not affect the streak"); },
      lockCustomerBookingPolicy: () => { throw Error("Only accepted cancellations need the policy lock"); },
    },
    "@/lib/request-guard": { withRequestLog: (_name, fn) => fn, RateLimitError: class extends Error {} },
    "@/lib/ticket": { omitTicket: row => row },
  });

  const response = await POST(
    { json: async () => ({ reason: "Changed plans" }) },
    { params: Promise.resolve({ id: booking.id }) },
  );

  assert.equal(response.status, 200);
  assert.equal((await response.json()).booking.status, "CANCELLED");
  assert.deepEqual(queuedNotifications, [["booking", "CANCELLED", "cancellation-event", "current-rider"]]);
});

class PolicyError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

const { cancellationPolicy, customerCancellationPolicy, lockCustomerBookingPolicy, requireCustomerBookingsOpen } =
  loadRouteModule("../src/lib/customer-cancellation.ts", { "./customer-access": { CustomerError: PolicyError } });
const startingTime = Date.parse("2026-12-09T01:00:00.000Z");
const minute = value => new Date(startingTime + value * 60_000);
const cancelled = value => ({ at: minute(value), kind: "cancelled" });
const completed = value => ({ at: minute(value), kind: "completed" });
function assertPolicy(events, now, count, until = null) {
  const policy = cancellationPolicy(events, minute(now));
  assert.equal(policy.consecutiveCancellations, count);
  assert.equal(policy.pausedUntil, until === null ? null : minute(until).toISOString());
}

test("the second consecutive cancellation warns and the third pauses for exactly 30 minutes", () => {
  assertPolicy([cancelled(2), cancelled(1)], 2, 2);
  assertPolicy([cancelled(2), cancelled(1), cancelled(3)], 3, 3, 33);
  assertPolicy([cancelled(1), cancelled(2), cancelled(3)], 33, 0);
});

test("a completion resets the streak but does not end an active pause", () => {
  assertPolicy([cancelled(1), cancelled(2), completed(3), cancelled(4)], 4, 1);
  const events = [cancelled(1), cancelled(2), cancelled(3), completed(4), cancelled(5), cancelled(32)];
  assertPolicy(events, 32, 3, 33);
  assertPolicy([...events, cancelled(33)], 33, 1);
});

test("an accepted cancellation records the event before returning the shared policy", async () => {
  const owner = { uid: "customer", name: "Customer", role: "CUSTOMER" };
  const events = [cancelled(1), cancelled(2)];
  const booking = { id: "ride", customerId: owner.uid, status: "ACCEPTED" };
  let locked = false;
  const tx = {
    $queryRaw: async (query, key) => {
      if (query.join("").includes("pg_advisory_xact_lock")) {
        assert.equal(key, "fetchit:customer-booking:customer");
        locked = true;
      }
      return [];
    },
    booking: {
      updateMany: async ({ where, data }) => {
        assert.equal(locked, true);
        if (booking.status !== where.status) return { count: 0 };
        Object.assign(booking, data);
        return { count: 1 };
      },
      findUniqueOrThrow: async () => booking,
    },
  };
  const db = { booking: { findUnique: async () => ({ ...booking }) }, $transaction: run => run(tx) };
  const deps = {
    "next/server": { NextResponse },
    "@/lib/db": { db },
    "@/lib/booking-events": { recordBookingEvent: async (_tx, id, actor, event) => {
      assert.equal(id, booking.id);
      assert.equal(actor.role, "CUSTOMER");
      assert.equal(event.fromStatus, "ACCEPTED");
      events.push(cancelled(3));
    } },
    "@/lib/customer-access": { requireCustomer: async () => owner, customerErrorResponse: error => { throw error; } },
    "@/lib/db-data": { bookingView: value => value },
    "@/lib/demo-payments": { cancelDemoPayment: async () => {} },
    "@/lib/request-guard": { withRequestLog: (_name, fn) => fn, RateLimitError: class extends Error {} },
    "@/lib/ticket": { omitTicket: value => value },
    "@/lib/customer-cancellation": { lockCustomerBookingPolicy, customerCancellationPolicy: async () => cancellationPolicy(events, minute(3)) },
  };
  const { POST, GET } = loadRouteModule("../src/app/api/bookings/[id]/cancel/route.ts", deps);
  const params = { params: Promise.resolve({ id: booking.id }) };
  assert.equal((await (await GET({}, params)).json()).cancellationPolicy.consecutiveCancellations, 2);
  const req = { json: async () => ({ reason: "Plans changed" }) };
  const result = await POST(req, params);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).cancellationPolicy.pausedUntil, minute(33).toISOString());
  assert.equal((await POST(req, params)).status, 400);
  assert.equal(events.length, 3);
});

test("only the owner's accepted customer cancellations are eligible and a paused account gets a retry time", async () => {
  const now = Date.now();
  const db = { $queryRaw: async (parts, ...args) => {
    const query = parts.join("?");
    assert.match(query, /SELECT DISTINCT booking\."id"/);
    assert.match(query, /event\."actorRole" = 'CUSTOMER'/);
    assert.match(query, /event\."fromStatus" = 'ACCEPTED'/);
    assert.deepEqual(args, ["owner", "owner", "owner"]);
    return [1, 2, 3].map(i => ({ at: new Date(now - 10000 + i), kind: "cancelled" }));
  } };
  assert((await customerCancellationPolicy(db, "owner")).pausedUntil);
  await assert.rejects(requireCustomerBookingsOpen(db, "owner"), error =>
    error.status === 423 && error.code === "CUSTOMER_BOOKINGS_PAUSED" && /PH time/.test(error.message));
});

test("routine status updates cannot replace an active cancellation policy notice", () => {
  const { reducer } = loadRouteModule("../src/hooks/use-toast.ts", { react: {} });
  const notice = { id: "pause", title: "New bookings paused", open: true, priority: "high" };
  const background = { type: "ADD_TOAST", toast: { id: "update", open: true, priority: "background" } };
  const state = reducer({ toasts: [] }, { type: "ADD_TOAST", toast: notice });
  assert.equal(reducer(state, background), state);
  assert.equal(reducer({ toasts: [{ ...notice, open: false }] }, background).toasts[0].id, "update");
});
