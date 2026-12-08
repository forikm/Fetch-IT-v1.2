import { test } from "node:test";
import assert from "node:assert/strict";
import fs from 'node:fs';
import { createRequire } from 'node:module';
const ts = createRequire(import.meta.url)('typescript');
const compile = file => ts.transpileModule(fs.readFileSync(new URL('../src/lib/' + file, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const expiry = {}; new Function('exports', compile('job-expiry.ts'))(expiry);
const payment = {}; new Function('exports', compile('payment-policy.ts'))(payment);
const logic = {}; new Function('exports', 'require', compile('booking-wait.ts'))(logic, name => name === './job-expiry' ? expiry : payment);
const { bookingWaitFeedback, bookingPaymentFeedback, cancelledBookingFeedback, mergeBookingUpdate, LONG_BOOKING_WAIT_MS } = logic;
const now = Date.parse("2026-10-30T10:00:00Z");
const booking = { id: "booking", type: "RIDE", status: "PENDING", createdAt: new Date(now - 30_000).toISOString() };

test('automatic matching explains searching without implying rider acceptance', () => {
  const feedback = bookingWaitFeedback({ ...booking, dispatch: { phase: 'SEARCHING' } }, now);
  assert.equal(feedback.title, 'Finding a driver');
  assert.match(feedback.message, /near your pickup/);
  assert.equal(bookingWaitFeedback({ ...booking, dispatch: { phase: 'OPEN' } }, now).kind, 'waiting');
});

test("unaccepted requests distinguish a recent wait from a long wait without inventing availability", () => {
  assert.equal(bookingWaitFeedback(booking, now).kind, "waiting");
  assert.equal(bookingWaitFeedback(booking, now).message, null);
  const long = bookingWaitFeedback({ ...booking, createdAt: new Date(now - LONG_BOOKING_WAIT_MS).toISOString() }, now);
  assert.equal(long.title, "No driver has accepted yet");
  assert.equal(long.wait, "Waiting 3 minutes");
  assert.doesNotMatch(long.message, /no drivers available|cancelled|expired/i);
  assert.equal(bookingWaitFeedback({ ...booking, type: "DELIVERY", createdAt: new Date(now - 240_000).toISOString() }, now).title, "No rider has accepted yet");
});

test("an offer awaits acceptance and never claims that the driver is heading to pickup", () => {
  const offered = bookingWaitFeedback({ ...booking, status: "MATCHED" }, now);
  assert.equal(offered.kind, "offered");
  assert.equal(offered.title, "Driver matched");
  assert.match(offered.message, /waiting for the driver to accept/i);
  assert.doesNotMatch(offered.message, /on the way|heading to pickup/);
});

test("a saved release reports the cancellation until a replacement is matched", () => {
  const released = { ...booking, riderReleasedAt: new Date(now).toISOString() };
  for (const paymentMethod of ["CASH", "DEMO_GCASH"]) {
    const pending = { ...released, paymentMethod };
    assert.equal(bookingWaitFeedback(pending, now).title, "Driver cancelled");
    assert.equal(bookingWaitFeedback({ ...pending, status: "MATCHED" }, now).title, "Driver matched");
    assert.equal(bookingWaitFeedback({ ...pending, status: "ACCEPTED" }, now), null);
  }
});

test("cash expiry and a recorded online test refund have distinct payment feedback", () => {
  const expired = { ...booking, status: "CANCELLED", cancellationReason: "Request expired: acceptance ended." };
  assert.equal(bookingPaymentFeedback({ ...booking, paymentMethod: "CASH" }).label, "Pay your driver at drop-off");
  assert.equal(cancelledBookingFeedback({ ...expired, paymentMethod: "CASH" }).title, "Booking expired");
  assert.equal(bookingPaymentFeedback({ ...expired, paymentMethod: "CASH" }).label, "No payment due");
  assert.equal(cancelledBookingFeedback({ ...expired, paymentMethod: "DEMO_GCASH", paymentStatus: "PAID" }).title, "Booking expired");
  const refunded = { ...expired, paymentMethod: "DEMO_GCASH", paymentStatus: "REFUNDED" };
  assert.equal(cancelledBookingFeedback(refunded).title, "Booking expired");
  assert.equal(cancelledBookingFeedback(refunded).message, "No driver accepted.");
  assert.equal(bookingPaymentFeedback(refunded).label, "Simulated refund");
  const cancelled = { ...refunded, cancellationReason: "Plans changed" };
  assert.equal(cancelledBookingFeedback(cancelled).title, "Booking cancelled");
  assert.equal(cancelledBookingFeedback(cancelled).message, null);
});

test("scheduled requests begin their wait when pickup becomes due", () => {
  const scheduled = { ...booking, createdAt: new Date(now - 86400000).toISOString(), scheduledAt: new Date(now + 60000).toISOString() };
  assert.equal(bookingWaitFeedback(scheduled, now).kind, "scheduled");
  assert.equal(bookingWaitFeedback(scheduled, now).wait, null);
  assert.equal(bookingWaitFeedback(scheduled, now + 90000).wait, "Waiting less than a minute");
  assert.equal(bookingWaitFeedback(scheduled, now + 240000).kind, "long");
});

test("future or invalid creation timestamps cannot produce a negative wait or a false long-wait warning", () => {
  for (const createdAt of ["invalid", new Date(now + 60000).toISOString()]) {
    assert.equal(bookingWaitFeedback({ ...booking, createdAt }, now).wait, "Waiting less than a minute");
  }
  for (const status of ["ACCEPTED", "PICKED_UP", "IN_TRANSIT", "DELIVERED", "CANCELLED"]) {
    assert.equal(bookingWaitFeedback({ ...booking, status }, now), null);
  }
});

test("a delayed check cannot undo a newer acceptance or cancellation", () => {
  for (const status of ["ACCEPTED", "CANCELLED"]) {
    const current = { status, updatedAt: new Date(now).toISOString() };
    assert.equal(mergeBookingUpdate(current, { status: "PENDING", updatedAt: new Date(now - 1000).toISOString() }), current);
    assert.equal(mergeBookingUpdate(current, { status: "IN_TRANSIT", updatedAt: new Date(now + 1000).toISOString() }).status, "IN_TRANSIT");
  }
});
