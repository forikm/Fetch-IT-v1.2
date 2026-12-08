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

function harness({ online = true, paused = false, released = false } = {}) {
  const booking = {
    id: "one", type: "RIDE", status: "PENDING", paymentMethod: "CASH", totalFare: 85,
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
  function render(status = "PENDING") {
    index = 0;
    return nodes(BookingWaitStatus({
      booking: { ...booking, status }, updatesPaused: paused, showPayment: true, showAccepted: true,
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
    assert.match(tree.find(node => node.type === "article").props.message, /Booking updates paused/);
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
