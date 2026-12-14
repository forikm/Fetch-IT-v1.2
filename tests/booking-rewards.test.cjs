/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS test harness */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

class CustomerError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

const modules = { "./customer-access": { CustomerError }, "./receipt-email": { scheduleReceiptDelivery() {} } };
function load(name) {
  const key = `./${name}`;
  if (modules[key]) return modules[key];
  const file = path.join(__dirname, "../src/lib", `${name}.ts`);
  const source = ts.transpileModule(readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  new Function("require", "exports", source)(id => id.startsWith("./") ? load(id.slice(2)) : require(id), exports);
  return modules[key] = exports;
}

const { rewardQuote } = load("reward-policy");
const { rewardWallet, exchangeReward, priceBookingReward } = load("booking-rewards");
const { completionPaymentError, deliveryCashCompletionError, cashDueForBooking } = load("payment-policy");
const { settleCoveredReward } = load("payments");

const { bookingVoucherChoices } = load("customer-booking-vouchers");
const { REWARD_SKUS } = load("reward-policy");
const wallet = REWARD_SKUS.map(sku => ({ id: sku + "-1", sku }));

for (const [vehicle, sku, discount, cap] of [
  ["MOTORCYCLE", "MOTORCYCLE_DISCOUNT", 15, 60],
  ["TRICYCLE", "TRICYCLE_DISCOUNT", 10, 50],
  ["SEDAN", "CAR_DISCOUNT", 25, 130],
]) {
  for (const type of ["RIDE", "DELIVERY"]) {
    test(`${vehicle} ${type} shows owned vouchers and only enables valid quotes`, () => {
      for (const fare of [undefined, discount, discount + 0.01, cap, cap + 0.01, 500]) {
        const choices = bookingVoucherChoices(wallet, null, type, vehicle, fare);
        assert.equal(choices.length, 4);
        for (const choice of choices) {
          const own = choice.voucher.sku === sku;
          const free = choice.voucher.sku === "STANDARD_RIDE";
          const eligible = (own && fare > discount) || (free && type === "RIDE" && fare !== undefined);
          assert.equal(!!choice.quote, eligible);
          assert.equal(!!choice.reason, !eligible);
          if (eligible) {
            const applied = free ? Math.min(cap, fare) : discount;
            assert.equal(choice.quote.discount, applied);
            assert.equal(choice.quote.due, Math.round((fare - applied) * 100) / 100);
            if (free) assert.ok(choice.title.endsWith("Up to ₱" + cap));
          }
          else if (free && type === "DELIVERY") assert.equal(choice.reason, "Rides only");
          else if (!free && !own) assert.equal(choice.reason, "Different vehicle");
        }
      }
    });
  }
}

test("the selected copy stays selected across refreshes and vehicle changes never transfer a discount", () => {
  const second = { id: "second", sku: "MOTORCYCLE_DISCOUNT" };
  const vouchers = [...wallet, second];
  const ride = bookingVoucherChoices(vouchers, second, "RIDE", "MOTORCYCLE", 63.30);
  assert.equal(ride.length, 4);
  assert.equal(ride.find(item => item.voucher.id === "second").quote.due, 48.30);
  const changed = bookingVoucherChoices(vouchers, second, "RIDE", "SEDAN", 110);
  assert.equal(changed.find(item => item.voucher.id === "second").quote, null);
  assert.ok(!bookingVoucherChoices(wallet, second, "RIDE", "MOTORCYCLE", 63.30).some(item => item.voucher.id === "second"));
});

test("vehicle vouchers use exact cents and cap the standard ride voucher by vehicle", () => {
  assert.deepEqual(rewardQuote("MOTORCYCLE_DISCOUNT", "RIDE", "MOTORCYCLE", 60.15), { discount: 15, due: 45.15 });
  assert.deepEqual(rewardQuote("TRICYCLE_DISCOUNT", "DELIVERY", "TRICYCLE", 50), { discount: 10, due: 40 });
  assert.deepEqual(rewardQuote("CAR_DISCOUNT", "RIDE", "SEDAN", 130), { discount: 25, due: 105 });
  for (const [vehicle, fare] of [["MOTORCYCLE", 60], ["TRICYCLE", 50], ["SEDAN", 130]]) {
    assert.deepEqual(rewardQuote("STANDARD_RIDE", "RIDE", vehicle, fare), { discount: fare, due: 0 });
    assert.equal(rewardQuote("STANDARD_RIDE", "DELIVERY", vehicle, fare), null);
    assert.deepEqual(rewardQuote("STANDARD_RIDE", "RIDE", vehicle, fare + 0.01), { discount: fare, due: 0.01 });
  }
  assert.equal(rewardQuote("CAR_DISCOUNT", "RIDE", "MOTORCYCLE", 60), null);
});

test("the shared wallet counts all eligible vehicles and subtracts legacy redemptions and exchanges once", async () => {
  const voucher = { id: "voucher-one", sku: "STANDARD_RIDE" };
  const tx = { checkoutDraft: { findMany: async () => [] }, booking: {
    count: async ({ where }) => {
      assert.deepEqual(where, { customerId: "customer-one", status: "DELIVERED", paymentMethod: "CASH", paymentStatus: "PAID", totalFare: { gt: 0 }, OR: [{ rewardStamps: null }, { rewardStamps: { not: 20 } }] });
      return 29;
    },
    aggregate: async ({ where }) => {
      assert.equal(where.rewardVoucherId, null);
      assert.deepEqual(where.status, { not: "CANCELLED" });
      assert.deepEqual(where.paymentStatus, { not: "REFUNDED" });
      return { _sum: { rewardStamps: 5 } };
    },
  }, rewardVoucher: {
    aggregate: async () => ({ _sum: { points: 20 } }),
    findMany: async ({ where }) => {
      assert.deepEqual(where.bookings.none, { status: { not: "CANCELLED" }, paymentStatus: { not: "REFUNDED" } });
      return [voucher];
    },
  } };
  assert.deepEqual(await rewardWallet(tx, "customer-one"), { enabled: true, points: 4, vouchers: [voucher] });
});

function enableRewards(testContext) {
  const flag = process.env.FETCHIT_REWARDS_ENABLED;
  process.env.FETCHIT_REWARDS_ENABLED = "1";
  testContext.after(() => { if (flag === undefined) delete process.env.FETCHIT_REWARDS_ENABLED; else process.env.FETCHIT_REWARDS_ENABLED = flag; });
}

test("exchanges lock the shared wallet and reuse an existing voucher after a lost response", async testContext => {
  enableRewards(testContext);
  const vouchers = new Map();
  let locked = false;
  const tx = {
    checkoutDraft: { findMany: async () => [] },
    $queryRaw(strings, owner) { assert.match(strings.join("?"), /pg_advisory_xact_lock/); assert.equal(owner, "fetchit:rewards:customer-one"); locked = true; },
    booking: { count: async () => { assert.ok(locked); return 20; }, aggregate: async () => ({ _sum: { rewardStamps: null } }) },
    rewardVoucher: {
      findUnique: async ({ where }) => vouchers.get(where.id) ?? null,
      aggregate: async () => ({ _sum: { points: Array.from(vouchers.values()).reduce((sum, voucher) => sum + voucher.points, 0) } }),
      create: async ({ data }) => { assert.ok(locked); vouchers.set(data.id, data); return data; },
      findMany: async () => Array.from(vouchers.values(), ({ id, sku }) => ({ id, sku })),
    },
  };
  const db = { $transaction: async callback => { locked = false; return callback(tx); } };
  const key = "same-request-key-1234";
  const first = await exchangeReward(db, "customer-one", "STANDARD_RIDE", key);
  assert.equal(first.points, 0);
  assert.equal(first.vouchers.length, 1);
  assert.deepEqual(await exchangeReward(db, "customer-one", "STANDARD_RIDE", key), first);
  await assert.rejects(exchangeReward(db, "customer-one", "CAR_DISCOUNT", key), { status: 409, message: /different reward/ });
  await assert.rejects(exchangeReward(db, "customer-one", "CAR_DISCOUNT", "new-request-key-1234"), { status: 409, message: /enough points/ });
  assert.equal(vouchers.size, 1);
});

test("checkout validates ownership, current availability, service and final amount under a wallet lock", async testContext => {
  enableRewards(testContext);
  let locked = false;
  let available = true;
  const tx = {
    checkoutDraft: { findMany: async () => [] },
    $queryRaw(strings, owner) { assert.match(strings.join("?"), /pg_advisory_xact_lock/); assert.equal(owner, "fetchit:rewards:customer-one"); locked = true; },
    rewardVoucher: { findFirst: async ({ where }) => {
      assert.ok(locked);
      assert.equal(where.customerId, "customer-one");
      assert.deepEqual(where.bookings.none, { status: { not: "CANCELLED" }, paymentStatus: { not: "REFUNDED" } });
      return available && where.id === "voucher-one" ? { sku: "STANDARD_RIDE" } : null;
    } },
  };
  const input = { customerId: "customer-one", type: "RIDE", vehicleClass: "SEDAN", totalFare: "130.00" };
  tx.checkoutDraft.findMany = async ({ where }) => {
    assert.equal(where.customerId, input.customerId);
    assert.equal(where.bookingId, null);
    assert.equal(where.OR[0].checkouts.some.status, "PENDING");
    assert.equal(where.OR[1].checkouts.some.xenditTestSession.is.sessionId.not, null);
    return where.id?.not === "same" ? [] : [{bookingData: {rewardVoucherId: "voucher-one"}}];
  };
  await assert.rejects(priceBookingReward(tx, input, "voucher-one", 0), /another checkout/);
  await assert.rejects(priceBookingReward(tx, input, "voucher-one", 0, "other"), /another checkout/);
  assert.equal((await priceBookingReward(tx, input, "voucher-one", 0, "same")).due, 0);
  tx.checkoutDraft.findMany = async () => [];
  assert.deepEqual(await priceBookingReward(tx, input, "voucher-one", 0), { discount: 130, due: 0, points: 20 });
  for (const [vehicleClass, discount] of [["MOTORCYCLE", 60], ["TRICYCLE", 50], ["SEDAN", 130]]) {
    const ride = { ...input, vehicleClass, totalFare: "500.00" };
    const due = 500 - discount;
    assert.deepEqual(await priceBookingReward(tx, ride, "voucher-one", due), { discount, due, points: 20 });
    await assert.rejects(priceBookingReward(tx, ride, "voucher-one", 0), { status: 409, message: /fare changed/ });
  }
  await assert.rejects(priceBookingReward(tx, input, "voucher-one", 45), { status: 409, message: /fare changed/ });
  await assert.rejects(priceBookingReward(tx, { ...input, type: "DELIVERY" }, "voucher-one", 0), { status: 409, message: /doesn’t match/ });
  await assert.rejects(priceBookingReward(tx, input, "another-voucher", 0), { status: 409, message: /no longer available/ });
  available = false;
  await assert.rejects(priceBookingReward(tx, input, "voucher-one", 0), { status: 409, message: /no longer available/ });
});

test("discounted delivery requires the cash due, and a free fare is settled exactly once at completion", async () => {
  const discounted = { type: "DELIVERY", paymentMethod: "CASH", totalFare: "60.00", rewardStamps: 5, rewardDiscount: "15.00", paymentStatus: "PAID", customerPaidAt: true, riderReceivedAt: true, customerPaidAmount: "45.00", riderReceivedAmount: "45.00" };
  assert.equal(cashDueForBooking(discounted.totalFare, discounted.rewardDiscount), 45);
  assert.equal(deliveryCashCompletionError(discounted), null);
  assert.match(deliveryCashCompletionError({ ...discounted, riderReceivedAmount: "60.00" }), /confirmations must match/);
  const free = { ...discounted, type: "RIDE", id: "free-ride", refCode: "RIDE-FREE", status: "IN_TRANSIT", rewardStamps: 20, rewardDiscount: "60.00", paymentStatus: "UNPAID", customerPaidAt: null, riderReceivedAt: null };
  const updates = [], events = [];
  const tx = { checkoutDraft: { findMany: async () => [] }, booking: { update: async data => updates.push(data) }, paymentEvent: { create: async event => events.push(event) } };
  const actor = { uid: "rider", name: "Rider", role: "RIDER" };
  const now = new Date("2026-11-30T08:00:00Z");
  const partial = { ...free, status: "DELIVERED", totalFare: "500.00", rewardDiscount: "130.00" };
  await settleCoveredReward(tx, partial, actor, now);
  assert.match(completionPaymentError(partial), /cash payment/);
  const paid = { ...partial, paymentStatus: "PAID", customerPaidAt: now, riderReceivedAt: now, customerPaidAmount: "370.00", riderReceivedAmount: "370.00" };
  assert.equal(completionPaymentError(paid), null);
  assert.match(completionPaymentError({ ...paid, riderReceivedAmount: "500.00" }), /must match/);
  await settleCoveredReward(tx, free, actor, now);
  assert.equal(updates.length, 0);
  await settleCoveredReward(tx, { ...free, status: "DELIVERED" }, actor, now);
  await settleCoveredReward(tx, { ...free, status: "DELIVERED", paymentStatus: "PAID" }, actor, now);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].data.paymentStatus, "PAID");
  assert.equal(updates[0].data.customerPaidAmount, undefined);
  assert.equal(events.length, 1);
  assert.equal(events[0].data.action, "REWARD_COVERED");
});
