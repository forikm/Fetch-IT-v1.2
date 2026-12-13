import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import crypto from "node:crypto";

const data = JSON.parse(fs.readFileSync(new URL("../public/service-area-data.json", import.meta.url), "utf8"));
function load(file, dependencies) {
  const exports = {};
  const source = ts.transpileModule(fs.readFileSync(new URL(file, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  vm.runInNewContext(source, { exports, console, Date, Buffer, Response, require(name) {
    if (name.endsWith("booking-telemetry")) return { timeBooking: (_, work) => work(), withBookingTelemetry: (_, work) => work };
    if (name in dependencies) return dependencies[name];
    throw Error(`Unexpected dependency ${name}`);
  } });
  return exports;
}
const area = load("../src/lib/service-area.ts", { "../../public/service-area-data.json": data });
const lingayen = { lat: 16.0206, lng: 120.2321, label: "Lingayen" };
const dagupan = { lat: 16.0433, lng: 120.3333, label: "Dagupan" };
const roadCoordinates = [[lingayen.lng, lingayen.lat], [120.28, 16.03], [dagupan.lng, dagupan.lat]];
const manila = { lat: 14.6, lng: 120.98, label: "Forged label: Pangasinan" };
const gulf = { lat: 16.1, lng: 120.23, label: "Lingayen" };
const pantal = { lat: 16.045, lng: 120.329, label: "Pantal River" };

test("Pangasinan land coverage includes Lingayen, Dagupan, Urdaneta and Alaminos", () => {
  for (const point of [lingayen, dagupan, { lat: 15.975, lng: 120.571 }, { lat: 16.155, lng: 119.98 }]) assert.equal(area.serviceAreaIssue(point), null);
});
test("province shape excludes Baguio, Manila, adjacent provinces and Lingayen Gulf despite matching labels", () => {
  for (const point of [manila, gulf, { lat: 16.413, lng: 120.596 }, { lat: 15.485, lng: 120.59 }]) assert.equal(area.serviceAreaIssue(point), "outside");
});
test("mapped inland water is unavailable even with a nearby street label", () => {
  assert.equal(area.serviceAreaIssue(pantal), "water");
  assert.match(area.bookingServiceAreaError(lingayen, pantal), /Area unavailable for drop-off.*land/);
});
test("missing, nonnumeric and nonfinite coordinates cannot pass coverage", () => {
  for (const value of [null, {}, { lat: "16.02", lng: 120.23 }, { lat: NaN, lng: 120.23 }, { lat: 16, lng: Infinity }, { lat: 91, lng: 120 }]) assert.equal(area.serviceAreaIssue(value), "invalid");
});

function handlers() {
  const calls = { quotes: 0, writes: 0 };
  const quote = () => { calls.quotes++; return { routeCoordinates: roadCoordinates, distanceKm: 10, straightLineKm: 8, surgeMultiplier: 1, fare: { totalFare: 100, baseFare: 50, currency: "PHP" }, etaMinutes: 20, vehicle: { id: "MOTORCYCLE", label: "Motor", includedKm: 1 } }; };
  const session = { uid: "fixture", name: "Fixture", role: "CUSTOMER" };
  class CustomerError extends Error { constructor(message, status) { super(message); this.status = status; } }
  const dependencies = {
    "@/lib/road-quote": { newRoadQuote: quote, confirmedRoadQuote: quote },
    "@/lib/road-routing": { RoutingError: class extends Error {} },
    "@/lib/customer-booking-pickup": {},
    "@/lib/matching-policy": { dispatchSelect: {} },
    "@/lib/push-delivery": { schedulePushDelivery() {} },
    "next/server": { NextResponse: Response },
    "@/lib/service-area": area,
    "@/lib/request-guard": { withRequestLog: (_, fn) => fn, limitRequests: async () => {}, safeErrorCode: () => "TEST" },
    "@/lib/fare": { quoteFare: quote, quoteRideFare: quote },
    "@/lib/constants": { isBookingVehicle: v => v === "MOTORCYCLE", PASSENGER_CAPACITY: { MOTORCYCLE: 1 }, VEHICLES: { MOTORCYCLE: { capacityKg: 20 } } },
    "@/lib/platform-settings": { platformSettings: async () => ({ settings: { rideEnabled: true, deliveryEnabled: true, vehicles: ["MOTORCYCLE"] } }) },
    "@/lib/pickup-schedule": { parsePickupSchedule: () => null },
    "@/lib/session": { getSession: async () => session },
    "@/lib/customer-access": { CustomerError, requireCustomer: async () => session, customerErrorResponse: error => Response.json({ error: error.message }, { status: error.status }) },
    "@/lib/db": { db: { user: { findUnique: async () => ({ role: "CUSTOMER", isBanned: false }) } } },
    "@/lib/booking-create": { bookingAttemptId: () => "fixture-attempt", findBookingAttempt: async () => null, createBookingWithRetry: async () => { calls.writes++; return {}; } },
    "@/lib/db-data": { bookingView: b => b },
    "@/lib/ticket": { omitTicket: b => b },
    "@/lib/payment-policy": { PAYMENT_METHOD_LABEL: { CASH: "Cash" }, isDemoPayment: () => false },
    "@/lib/online-checkout": { prepareOnlineCheckout: async () => { calls.writes++; return {}; } },
    "@/lib/dispatch": {},
  };
  return { calls, fare: load("../src/app/api/fare/estimate/route.ts", dependencies).POST, booking: load("../src/app/api/bookings/route.ts", dependencies).POST };
}
test("both APIs reject forged unavailable pickup and drop-off for rides and deliveries before any quote or booking write", async () => {
  const { calls, fare, booking } = handlers();
  for (const handler of [fare, booking]) for (const type of ["RIDE", "DELIVERY"]) for (const side of ["pickup", "dropoff"]) for (const point of [manila, gulf, pantal]) {
    const body = { pickup: lingayen, dropoff: dagupan, vehicleClass: "MOTORCYCLE", cargoWeightKg: 2, passengers: 1, type, [side]: point };
    const response = await handler(new Request("https://fixture.invalid/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    assert.equal(response.status, 422);
    assert.match((await response.json()).error, /Area unavailable/);
  }
  assert.equal(calls.quotes, 0);
  assert.equal(calls.writes, 0);
});
test("valid Pangasinan route returns fare and road geometry for both services", async () => {
  const { fare } = handlers();
  for (const type of ["RIDE", "DELIVERY"]) {
    const response = await fare(new Request("https://fixture.invalid/api", { method: "POST", body: JSON.stringify({ pickup: lingayen, dropoff: dagupan, vehicleClass: "MOTORCYCLE", cargoWeightKg: 2, passengers: 1, type }) }));
    assert.equal(response.status, 200);
    const quote = await response.json();
    assert.equal(quote.fare.totalFare, 100);
    assert.deepEqual(quote.routeCoordinates, roadCoordinates);
  }
});

test("an older out-of-area online draft cannot become a booking; cancellation still works", async () => {
  let writes = 0;
  class PaymentError extends Error { constructor(message, status) { super(message); this.status = status; } }
  const transaction = {
    demoCheckout: { findUnique: async () => ({ draftId: "draft" }), findUniqueOrThrow: async () => ({ id: "checkout", status: "PENDING" }), update: async () => { writes++; } },
    checkoutDraft: { findUniqueOrThrow: async () => ({ id: "draft", customerId: "fixture", expiresAt: new Date(Date.now() + 100000), bookingData: { type: "DELIVERY", paymentMethod: "DEMO_GCASH", pickupLat: manila.lat, pickupLng: manila.lng, dropoffLat: dagupan.lat, dropoffLng: dagupan.lng } }) },
    $queryRaw: async () => [],
  };
  const { resolveOnlineCheckout } = load("../src/lib/online-checkout.ts", {
    "./automatching": {}, "./rider-push-tasks": {}, "./push-delivery": {},
    "node:crypto": crypto, "./service-area": area, "./customer-access": {}, "./payments": { PaymentError },
    "./ticket": {}, "./fare": {}, "./payment-policy": { isDemoPayment: () => true },
    "./booking-rating": { requireCompletedBookingRatings: async () => {} },
    "./xendit-test": {},
    "./active-passenger-ride": { requirePassengerRideSlot: async () => {} },
    "./customer-cancellation": { lockCustomerBookingPolicy: async () => {}, requireCustomerBookingsOpen: async () => {} },
    "./receipt-email": { scheduleReceiptDelivery: () => { throw Error("Must not send mail"); } },
  });
  const db = { $transaction: async fn => fn(transaction) }, actor = { uid: "fixture", role: "CUSTOMER" };
  await assert.rejects(resolveOnlineCheckout(db, "checkout", actor, "SUCCEEDED"), error => error.status === 422 && /Area unavailable/.test(error.message));
  assert.equal(writes, 0);
  assert.equal(await resolveOnlineCheckout(db, "checkout", actor, "CANCELLED"), null);
  assert.equal(writes, 1);
});

test("a pending rating blocks checkout success before any payment or booking write", async () => {
  let writes = 0;
  const blocked = Object.assign(new Error("Rate your completed booking."), { code: "RATING_REQUIRED", status: 409 });
  const { resolveOnlineCheckout } = load("../src/lib/online-checkout.ts", {
    "./automatching": {}, "./rider-push-tasks": {}, "./push-delivery": {}, "node:crypto": crypto,
    "./service-area": area, "./customer-access": {}, "./payments": { PaymentError: Error }, "./ticket": {}, "./fare": {},
    "./payment-policy": { isDemoPayment: () => true }, "./receipt-email": {},
    "./xendit-test": {},
    "./active-passenger-ride": { requirePassengerRideSlot: async () => {} },
    "./customer-cancellation": { lockCustomerBookingPolicy: async () => {}, requireCustomerBookingsOpen: async () => {} },
    "./booking-rating": { requireCompletedBookingRatings: async (_tx, uid) => { assert.equal(uid, "fixture"); throw blocked; } },
  });
  const tx = {
    demoCheckout: {
      findUnique: async () => ({ draftId: "draft" }),
      findUniqueOrThrow: async () => ({ status: "PENDING" }),
      update: async () => { writes++; },
    },
    checkoutDraft: { findUniqueOrThrow: async () => ({ customerId: "fixture", expiresAt: new Date(Date.now() + 100000), bookingData: { type: "DELIVERY" } }) },
    booking: { create: async () => { writes++; } },
    $queryRaw: async () => [],
  };
  await assert.rejects(resolveOnlineCheckout({ $transaction: async fn => fn(tx) }, "checkout", { uid: "fixture", role: "CUSTOMER" }, "SUCCEEDED"), { code: "RATING_REQUIRED" });
  assert.equal(writes, 0);
});

test("a paused customer cannot settle an already open online checkout and can still cancel it", async () => {
  let writes = 0;
  const tx = {
    $queryRaw: async () => [],
    demoCheckout: {
      findUnique: async () => ({ draftId: "draft" }),
      findUniqueOrThrow: async () => ({ status: "PENDING" }),
      update: async ({ data }) => { assert.equal(data.status, "CANCELLED"); writes++; },
    },
    checkoutDraft: { findUniqueOrThrow: async () => ({ customerId: "fixture", expiresAt: new Date(Date.now() + 100000), bookingData: { type: "RIDE", paymentMethod: "DEMO_GCASH" } }) },
  };
  const { resolveOnlineCheckout } = load("../src/lib/online-checkout.ts", {
    "./automatching": {}, "./rider-push-tasks": {}, "./push-delivery": {}, "node:crypto": crypto,
    "./service-area": area, "./customer-access": {}, "./payments": { PaymentError: Error }, "./ticket": {}, "./fare": {},
    "./payment-policy": { isDemoPayment: () => true }, "./receipt-email": {}, "./booking-rating": {},
    "./xendit-test": {},
    "./active-passenger-ride": { requirePassengerRideSlot: async () => {} },
    "./customer-cancellation": {
      lockCustomerBookingPolicy: async transaction => assert.equal(transaction, tx),
      requireCustomerBookingsOpen: async () => { throw Object.assign(new Error("New bookings are paused."), { status: 423 }); },
    },
  });
  const db = { $transaction: run => run(tx) };
  const actor = { uid: "fixture", role: "CUSTOMER" };
  await assert.rejects(resolveOnlineCheckout(db, "checkout", actor, "SUCCEEDED"), { status: 423 });
  assert.equal(writes, 0);
  assert.equal(await resolveOnlineCheckout(db, "checkout", actor, "CANCELLED"), null);
  assert.equal(writes, 1);
});
