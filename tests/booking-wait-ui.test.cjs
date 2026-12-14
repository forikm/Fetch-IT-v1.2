/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
function compile(file, dependencies = {}) {
  const source = fs.readFileSync(path.join(root, file), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const exports = {};
  new Function("exports", "require", outputText)(exports, name => {
    assert(Object.hasOwn(dependencies, name), `Unexpected dependency ${name}`);
    return dependencies[name];
  });
  return exports;
}

const logic = compile("src/lib/booking-wait.ts", {
  "./job-expiry": compile("src/lib/job-expiry.ts"),
  "./payment-policy": compile("src/lib/payment-policy.ts"),
});
const element = (type, props) => ({ type, props });
const nodes = node => !node || typeof node !== "object" ? [] : Array.isArray(node) ? node.flatMap(nodes) : [node, ...nodes(node.props?.children)];

function harness({ online = true, paused = false, released = false, paymentMethod = "CASH", paymentStatus, totalFare = 85, rewardDiscount } = {}) {
  const booking = {
    id: "one", type: "RIDE", status: "PENDING", paymentMethod, paymentStatus, totalFare, rewardDiscount,
    createdAt: new Date(Date.now() - 60_000).toISOString(), riderReleasedAt: released ? new Date().toISOString() : null,
  };
  let index = 0;
  const state = [];
  const updates = [];
  const { BookingWaitStatus } = compile("src/components/fetchit/customer/booking-wait-status.tsx", {
    react: {
      useState(initial) {
        const slot = index++;
        if (!(slot in state)) state[slot] = typeof initial === "function" ? initial() : initial;
        return [state[slot], value => { state[slot] = value; }];
      },
      useEffect() {},
    },
    "react/jsx-runtime": { jsx: element, jsxs: element },
    "lucide-react": {},
    "./booking-feedback-card": { BookingFeedbackCard: "article" },
    "./booking-feedback.module.css": { default: {} },
    "../shared/cancel-booking": { CancelBooking: "cancel-booking" },
    "@/components/ui/button": { Button: "button" },
    "@/lib/booking-wait": logic,
    "@/lib/customer-booking-ui": { formatPeso: amount => "₱" + amount },
    "@/lib/pickup-schedule": {},
    "@/lib/store": { useAppStore: selector => selector({ offlineAccess: false }) },
    "@/hooks/use-online-status": { useOnlineStatus: () => online },
  });
  function render(status = "PENDING", matchedBeforeAcceptance = false) {
    index = 0;
    return nodes(BookingWaitStatus({
      booking: { ...booking, status, matchedBeforeAcceptance }, updatesPaused: paused, showPayment: true, showAccepted: true,
      onCancelled() {}, onUpdated: update => updates.push(update),
    }));
  }
  return { render, updates };
}

test("live status is displayed without a manual update button", () => {
  const { render } = harness();
  for (const [status, title] of [["PENDING", "Finding a driver"], ["MATCHED", "Driver matched"], ["ACCEPTED", "Driver accepted"]]) {
    const tree = render(status);
    assert.equal(tree.find(node => node.type === "article").props.title, title);
    assert.equal(tree.some(node => node.type === "button"), false);
  }
});

test("paused and offline views retain the reconnect message without a manual update button", () => {
  for (const online of [true, false]) {
    const tree = harness({ online, paused: true }).render();
    assert.equal(tree.find(node => node.type === "article").props.label, "Updates paused");
    assert.equal(tree.find(node => node.type === "article").props.message, "Reconnect for updates.");
    assert.equal(tree.some(node => node.type === "button"), false);
  }
});

test("a released driver still offers keep looking and cancellation", () => {
  const { render, updates } = harness({ released: true });
  const tree = render();
  const keepLooking = tree.find(node => node.type === "button");
  assert.equal(keepLooking.props.children, "Keep looking");
  keepLooking.props.onClick();
  assert.equal(render().find(node => node.type === "article").props.title, "Finding another driver");
  const update = { status: "CANCELLED" };
  tree.find(node => node.type === "cancel-booking").props.onCancelled(update);
  assert.deepEqual(updates, [update]);
});

test("cancelled bookings present the refund and no-charge note in the single status card", () => {
  const tree = harness({ paymentMethod: "DEMO_MAYA", paymentStatus: "REFUNDED", totalFare: 500, rewardDiscount: 130 }).render("CANCELLED");
  const cards = tree.filter(node => node.type === "article");
  assert.equal(cards.length, 1);
  assert.equal(cards[0].props.title, "Booking cancelled");
  assert.equal(cards[0].props.message, null);
  const text = nodes(cards[0]).flatMap(node => [node.props?.children].flat().filter(value => typeof value === "string"));
  assert.equal(text.filter(value => value === "Simulated refund").length, 1);
  assert(text.includes("Maya"));
  assert(text.join("").includes("₱370"));
  assert(text.includes("No money was charged."));
  assert.equal(tree.some(node => node.props?.["aria-label"] === "Booking payment"), false);
});

test("fast acceptance keeps a recorded match visible while a direct claim shows only acceptance", () => {
  const { render } = harness();
  assert.equal(render("ACCEPTED", true).find(node => node.type === "article").props.label, "Driver matched ✓");
  assert.equal(render("ACCEPTED").find(node => node.type === "article").props.label, undefined);
});

test("the customer match milestone comes from the current rider's acceptance event", () => {
  const { bookingWithPickupStage } = compile("src/lib/customer-booking-pickup.ts", {
    "./pickup-progress": compile("src/lib/pickup-progress.ts"),
  });
  const { riderId, createdAt, ...base } = {
    id: "booking", type: "RIDE", status: "ACCEPTED", riderId: "current", createdAt: new Date(),
  };
  const acceptance = { riderId, fromStatus: "MATCHED", toStatus: "ACCEPTED", reason: null, createdAt };
  assert.equal(bookingWithPickupStage({ ...base, riderId, createdAt, events: [acceptance] }).matchedBeforeAcceptance, true);
  assert.equal(bookingWithPickupStage({ ...base, riderId, createdAt, events: [{ ...acceptance, riderId: "previous" }] }).matchedBeforeAcceptance, false);
  assert.equal(bookingWithPickupStage({ ...base, riderId, createdAt, events: [{ ...acceptance, fromStatus: "PENDING" }] }).matchedBeforeAcceptance, false);
});

test("waiting and accepted rides show the balance after the voucher", () => {
  for (const status of ["PENDING", "ACCEPTED"]) {
    for (const [totalFare, due] of [[500, 370], [130, 0]]) {
      const tree = harness({ paymentMethod: "CASH", totalFare, rewardDiscount: 130 }).render(status);
      assert.ok(tree.some(n => n.type === "strong" && n.props.children === "₱" + due));
      assert.ok(tree.some(n => n.props?.children === (due ? "Pay your driver at drop-off" : "No cash due")));
    }
  }
});
