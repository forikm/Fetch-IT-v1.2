/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS test harness */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

class CheckoutError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}
function load(name, dependencies, globals = {}) {
  const exports = {};
  const source = readFileSync(require("node:path").join(__dirname, "../src/lib", name + ".ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  vm.runInNewContext(outputText, { exports, require: id => dependencies[id] ?? {}, ...globals });
  return exports;
}

const sessionId = "ps-661f87c614802d6c402cd82d";
const actor = { uid: "owner", role: "CUSTOMER", name: "Customer" };
function fixture(behavior, { serviceType = "RIDE", activeRide = false, pendingOtherCheckout = false } = {}) {
  const calls = [];
  let customerLocked = false;
  const provider = load("xendit-test", {
    "./customer-access": { CustomerError: CheckoutError },
    "./payment-policy": { amountInCents: amount => Math.round(Number(amount) * 100) },
  }, {
    Buffer, URL, AbortSignal,
    fetch: async (url, options) => {
      calls.push({ method: options.method, url, body: options.body && JSON.parse(options.body) });
      const state = behavior(url);
      if (state === "conflict") return Response.json({}, { status: 422 });
      return Response.json({
        payment_session_id: sessionId, reference_id: options.body && url.endsWith("/sessions")
          ? JSON.parse(options.body).reference_id : "checkout",
        country: "PH", currency: "PHP", session_type: "PAY", mode: "PAYMENT_LINK", amount: 45, status: state,
        payment_link_url: "https://dev.xen.to/test",
      });
    },
  });
  const config = { key: "fixture", origin: "https://customer.example" };
  const checkout = { id: "checkout", draftId: "draft", status: "PENDING", xenditTestSession: { sessionId } };
  const draft = { id: "draft", customerId: "owner", bookingId: null, expiresAt: new Date(Date.now() + 20 * 60_000),
    bookingData: { type: serviceType, paymentMethod: "DEMO_BANK", totalFare: 45 } };
  checkout.draft = draft;
  const db = {
    $transaction: fn => fn(db),
    $queryRaw: async () => {},
    demoCheckout: {
      findUnique: async () => checkout,
      findUniqueOrThrow: async () => checkout,
      findFirst: async ({ where }) => {
        assert(customerLocked);
        assert.equal(where.draft.id.not, draft.id);
        return pendingOtherCheckout ? { id: "other-checkout" } : null;
      },
      findMany: async () => checkout.status === "PENDING" ? [checkout] : [],
      update: async ({data}) => Object.assign(checkout, data),
    },
    booking: { findFirst: async () => {
      assert(customerLocked);
      return activeRide ? { id: "active-ride" } : null;
    } },
    xenditTestSession: { update: async ({ data }) => Object.assign(checkout.xenditTestSession, data) },
    checkoutDraft: {
      findUniqueOrThrow: async () => draft,
      update: async ({data}) => Object.assign(draft, data),
    },
  };
  const service = load("online-checkout", {
    "./payment-policy": load("payment-policy", {}),
    "./payments": { PaymentError: CheckoutError },
    "./active-passenger-ride": load("active-passenger-ride", {
      "./booking-status-query": load("booking-status-query", {}),
      "./job-expiry": load("job-expiry", {}),
      "./customer-access": { CustomerError: CheckoutError },
    }),
    "./customer-cancellation": {
      requireCustomerBookingsOpen: async () => {},
      lockCustomerBookingPolicy: async (_tx, customerId) => {
        assert.equal(customerId, actor.uid);
        customerLocked = true;
      },
    },
    "./xendit-test": { ...provider, xenditTestConfig: () => config },
  });
  return { calls, provider, config, checkout, draft,
    close: (as = actor) => service.closeOnlineCheckout(db, "checkout", as),
    start: () => {
      checkout.xenditTestSession.sessionId = null;
      return service.handleXenditCheckout(db, "checkout", actor, "start");
    },
  };
}


test("voucher checkout saves the server quote, charges the balance once and refunds only that balance", async () => {
  const policy = load("payment-policy", {});
  const rewards = load("booking-rewards", {
    "./reward-policy": load("reward-policy", { "./payment-policy": policy }),
    "./customer-access": { CustomerError: CheckoutError },
  }, { process: { env: { FETCHIT_REWARDS_ENABLED: "1" } } });
  const service = load("online-checkout", {
    "node:crypto": require("node:crypto"),
    "./payment-policy": policy, "./booking-rewards": rewards,
    "./payments": { PaymentError: CheckoutError },
    "./customer-access": { CustomerError: CheckoutError },
    "./booking-rating": { requireCompletedBookingRatings() {} },
    "./active-passenger-ride": { requirePassengerRideSlot() {} },
    "./customer-cancellation": { lockCustomerBookingPolicy() {}, requireCustomerBookingsOpen() {} },
    "./xendit-test": { xenditTestConfig: () => null },
    "./service-area": { bookingServiceAreaError: () => null },
    "./ticket": { generateTicketId: () => "ticket" }, "./fare": { generateRefCode: () => "ref" },
    "./automatching": { queueAutomaticMatching() {} }, "./rider-push-tasks": { queueRiderPushTask() {} },
    "./receipt-email": { scheduleReceiptDelivery() {} }, "./push-delivery": { schedulePushDelivery() {} },
  });
  const payments = load("demo-payments", {
    "./payment-policy": policy,
    "./fare-policy": { readFareSnapshot: () => ({ transportFare: 485, bookingFee: 15 }) },
  });
  for (const [type, vehicleClass, sku, discount] of [
    ["RIDE","SEDAN","STANDARD_RIDE",130], ["RIDE","MOTORCYCLE","STANDARD_RIDE",60],
    ["RIDE","TRICYCLE","STANDARD_RIDE",50], ["DELIVERY","SEDAN","CAR_DISCOUNT",25],
    ["DELIVERY","MOTORCYCLE","MOTORCYCLE_DISCOUNT",15], ["DELIVERY","TRICYCLE","TRICYCLE_DISCOUNT",10],
  ]) {
    const order = { type, vehicleClass, id:"draft", customerId:actor.uid, paymentMethod:"DEMO_MAYA", totalFare:500, demoCommissionBps:0 };
    const reward = { voucherId:"voucher", due:500-discount };
    let draft, attempt, booking, available = true, count = 0;
    const events = [];
    const db = {
      $transaction: fn => fn(db), $queryRaw() {},
      $executeRaw(_sql, id, customerId, requestHash, data, expiresAt) {
        draft ??= { id, customerId, requestHash, bookingData:JSON.parse(data), expiresAt };
      },
      rewardVoucher: { findFirst: () => available ? {sku} : null },
      checkoutDraft: {
        findMany: () => [], findUniqueOrThrow: () => draft,
        update: ({data}) => Object.assign(draft,data),
      },
      demoCheckout: {
        findFirst: ({where}) => !where.status || attempt?.status === where.status ? attempt : null,
        findUnique: () => attempt, findUniqueOrThrow: () => attempt,
        create: ({data}) => attempt = { id:"checkout",status:"PENDING",...data },
        update: ({data}) => Object.assign(attempt,data), updateMany() {},
      },
      booking: {
        create: ({data}) => { count++; return booking = data; },
        findUniqueOrThrow: () => booking, update: ({data}) => booking = {...booking, ...data},
      },
      paymentEvent: { create: ({data}) => events.push(data) },
    };
    await service.prepareOnlineCheckout(db,order,{...order,reward},reward);
    assert.equal(draft.bookingData.rewardDiscount,discount);
    assert.equal(draft.bookingData.totalFare,500);
    assert.equal(count,0);
    await service.resolveOnlineCheckout(db,"checkout",actor,"FAILED");
    available = false;
    await assert.rejects(service.retryOnlineCheckout(db,"checkout",actor),/no longer available/);
    available = true;
    await service.retryOnlineCheckout(db,"checkout",actor);
    await service.resolveOnlineCheckout(db,"checkout",actor,"SUCCEEDED");
    await service.resolveOnlineCheckout(db,"checkout",actor,"SUCCEEDED");
    assert.equal(count,1);
    assert.equal(booking.customerPaidAmount,reward.due);
    assert.equal(booking.rewardVoucherId,reward.voucherId);
    assert.equal(booking.paymentEvents.create[0].amount,discount);
    assert.equal(booking.paymentEvents.create[1].amount,reward.due);
    await payments.settleDemoEarnings(db,{...booking,status:"DELIVERED",riderId:"driver",demoRiderEarnings:null});
    assert.equal(booking.demoRiderEarnings,485);
    await payments.cancelDemoPayment(db,booking,actor);
    assert.equal(events.at(-1).amount,reward.due);
    assert.equal(booking.paymentStatus,"REFUNDED");
  }
});

test("a cancelled Xendit session seals the draft and the new session requests the selected channel", async () => {
  const app = fixture(url => url.endsWith("/cancel") ? "CANCELED" : "ACTIVE");
  assert.equal((await app.close()).bookingId, null);
  assert.equal(app.checkout.status, "CANCELLED");
  assert(app.draft.expiresAt <= new Date());
  assert.equal(app.calls[0].method, "POST");
  assert.match(app.calls[0].url, new RegExp("/sessions/" + sessionId + "/cancel$"));
  await app.provider.createXenditTestSession(app.config, { checkoutId: "new-checkout", fare: 45 }, "DEMO_BANK", new Date(Date.now() + 20 * 60_000));
  assert.deepEqual(app.calls[1].body.allowed_payment_channels, ["CARDS"]);
  assert.match(app.calls[1].body.cancel_return_url, /xendit=cancel$/);
  assert.equal((await app.close()).bookingId, null);
  assert.equal(app.calls.length, 2);
});

test("Xendit receives and verifies only the balance on voucher checkouts", async () => {
  for (const [paymentMethod,channel] of [["DEMO_BANK","CARDS"],["DEMO_MAYA","PAYMAYA"],["DEMO_GCASH","GCASH"]]) {
    const app = fixture(url => url.endsWith("/cancel") ? "CANCELED" : "ACTIVE");
    Object.assign(app.draft.bookingData, {paymentMethod,totalFare:175,rewardVoucherId:"voucher",rewardDiscount:130});
    assert.equal((await app.start()).status, "PENDING");
    assert.equal(app.calls[0].body.amount, 45);
    assert.deepEqual(app.calls[0].body.allowed_payment_channels,[channel]);
    await app.close();
    assert.equal(app.checkout.status, "CANCELLED");
  }
});

test("an active ride or another live ride checkout blocks starting Xendit before the provider call", async () => {
  for (const [options, code] of [
    [{ activeRide: true }, "ACTIVE_PASSENGER_RIDE"],
    [{ pendingOtherCheckout: true }, "RIDE_CHECKOUT_PENDING"],
  ]) {
    const app = fixture(() => "ACTIVE", options);
    await assert.rejects(app.start(), { code, status: 409 });
    assert.equal(app.calls.length, 0);
  }
  const delivery = fixture(() => "ACTIVE", { serviceType: "DELIVERY", activeRide: true, pendingOtherCheckout: true });
  assert.equal((await delivery.start()).status, "PENDING");
  assert.equal(delivery.calls.length, 1);
});

test("an active session is kept when cancellation cannot be verified", async () => {
  const app = fixture(url => url.endsWith("/cancel") ? "conflict" : "ACTIVE");
  await assert.rejects(app.close(), /previous payment is still open/);
  assert.equal(app.checkout.status, "PENDING");
  assert(app.draft.expiresAt > new Date());
  assert.deepEqual(app.calls.map(call => call.method), ["POST", "GET"]);
});

test("a booking already paid is recovered and a checkout owned by another customer is refused", async () => {
  const app = fixture(() => { throw new Error("Unexpected provider call"); });
  await assert.rejects(app.close({ ...actor, uid: "other" }), error => error.status === 404);
  app.draft.bookingId = "confirmed";
  assert.equal((await app.close()).bookingId, "confirmed");
  assert.equal(app.calls.length, 0);
});
