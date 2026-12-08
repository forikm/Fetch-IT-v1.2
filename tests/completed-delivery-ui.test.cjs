/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), ts = require("typescript");
const jsx = { jsx: (type, props, key) => ({ type, props, key }), jsxs: (type, props, key) => ({ type, props, key }) };
const nodes = node => !node || typeof node !== "object" ? [] : Array.isArray(node) ? node.flatMap(nodes) : [node, ...nodes(node.props?.children)];
const text = tree => nodes(tree).flatMap(n => [n.props?.children].flat().filter(v => typeof v === "string")).join(" ");
const flush = () => new Promise(resolve => setImmediate(resolve));
const booking = { id: "delivery-1", refCode: "FIT-1", type: "DELIVERY", status: "DELIVERED", riderId: "rider-1", rider: null,
  pickupLabel: "Market", dropoffLabel: "Capitol", vehicleClass: "MOTORCYCLE", totalFare: 69, distanceKm: 1, createdAt: "2026-11-01T01:00:00Z", updatedAt: "2026-11-01T02:00:00Z", deliveryProofs: [] };

function hooks() {
  const slots = [], pending = [];
  let index = 0;
  const changed = (old, deps) => !old || deps.some((value, i) => !Object.is(value, old[i]));
  return {
    reset() { index = 0; },
    effects() { for (const effect of pending.splice(0)) effect(); },
    react: {
      useState(initial) { const i = index++; if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial; return [slots[i], next => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }]; },
      useRef(initial) { return slots[index++] ??= { current: initial }; },
      useMemo(fn, deps) { const i = index++; if (!slots[i] || changed(slots[i].deps, deps)) slots[i] = { deps, value: fn() }; return slots[i].value; },
      useCallback(fn, deps) { const i = index++; if (!slots[i] || changed(slots[i].deps, deps)) slots[i] = { deps, value: fn }; return slots[i].value; },
      useEffect(fn, deps) { const i = index++, old = slots[i]; if (changed(old?.deps, deps)) { slots[i] = { deps, cleanup: old?.cleanup }; pending.push(() => { old?.cleanup?.(); slots[i].cleanup = fn(); }); } },
    },
  };
}

function load(h, overrides = {}) {
  const exports = {}, store = { user: { id: "customer-1" }, bookingsTab: "history", offlineAccess: false, newBookingRequested: false };
  store.setBookingsTab = tab => { store.bookingsTab = tab; };
  const useAppStore = selector => selector(store); useAppStore.getState = () => store;
  const mocks = {
    react: h.react,
    "@/lib/store": { useAppStore },
    "@/hooks/use-online-status": { useOnlineStatus: () => true },
    "@/hooks/use-toast": { useToast: () => ({ toast() {} }) },
    "@/hooks/use-completed-booking-ratings": { useCompletedBookingRatings: () => ({ ratingBooking: null, observeRatings: observe, dismissRating() {} }) },
    "@/hooks/use-booking-updates": { useBookingUpdates: () => ({ lastChecked: null, offline: false }) },
    "@/hooks/use-customer-overlay-history": { useCustomerOverlayHistory() {} },
    "@/hooks/use-tracking-updates": { useTrackingUpdates() {} },
    "@/hooks/use-booking-route-change": { useBookingRouteChange: () => ({ latest: null, approved: null }) },
    "@/lib/route-change-types": { routeChangeLeg: () => null },
    "@/lib/booking-status-query": { isActiveBooking: status => !["DELIVERED", "CANCELLED"].includes(status) },
    "@/lib/booking-wait": { isAwaitingAcceptance: status => ["PENDING", "MATCHED"].includes(status), bookingPaymentFeedback: () => null, mergeBookingUpdate: (a, b) => ({ ...a, ...b }) },
    "@/lib/offline-data": { readSnapshot: () => null, saveSnapshot() {} },
    "../shared/history-filters": { HistoryFilters: "HistoryFilters", emptyHistoryFilter: { query: "", status: "", from: "", to: "" } },
    "@/lib/customer-booking-ui": { customerStatusLabel: status => status, formatPeso: value => `₱${value}`, locationUpdateLabel: () => "", routeTimeLabel: () => "" },
    "@/lib/constants": { VEHICLES: { MOTORCYCLE: { label: "Motorcycle" } } },
    "@/lib/utils": { cn: (...values) => values.filter(Boolean).join(" ") },
    ...overrides,
  };
  const source = ts.transpileModule(fs.readFileSync("src/components/fetchit/customer/customer-dashboard.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  new Function("exports", "require", "window", source + "\nexports.TrackingView = TrackingView;")(exports, name => {
    if (name === "react/jsx-runtime") return jsx;
    return mocks[name] ?? new Proxy({}, { get: (_, key) => String(key) });
  }, { addEventListener() {}, removeEventListener() {} });
  return { ...exports, store };
}
function observe() {}

async function dashboard(reply) {
  const h = hooks(), requests = [];
  const app = load(h, { "@/lib/offline-bookings": { readCustomerBooking: async (_user, path, signal) => {
    requests.push({ path, signal });
    return path.includes("?") ? { data: { bookings: [booking], nextCursor: null }, cached: false } : reply(path, signal);
  } } });
  const render = () => { h.reset(); const tree = nodes(app.CustomerDashboard({})); h.effects(); return tree; };
  render(); await flush();
  return { render, requests, store: app.store };
}

test("history can show its saved list before the refresh starts", () => {
  const h = hooks();
  const reads = [];
  const app = load(h, {
    "@/lib/offline-data": { readSnapshot(userId, path) {
      reads.push({ userId, path });
      return { data: { bookings: [booking], nextCursor: null }, savedAt: Date.now() };
    } },
  });
  h.reset();
  const tree = nodes(app.CustomerDashboard({ bookingType: "DELIVERY" }));
  assert.deepEqual(reads, [{ userId: "customer-1", path: "/api/bookings?filter=history&type=DELIVERY" }]);
  assert(tree.some(node => node.type === "BookingHistoryRow" && node.props.booking === booking));
  assert(!tree.some(node => node.props?.["aria-busy"] === true));
});

test("switching tabs shows only the destination cache and warns only when the refresh falls back to it", async () => {
  const h = hooks();
  const savedAt = Date.now() - 60000;
  const snapshot = path => ({
    data: { bookings: path.includes("filter=history") ? [booking] : [], nextCursor: null },
    savedAt,
  });
  const requests = [];
  const app = load(h, {
    "@/lib/offline-data": { readSnapshot: (_user, path) => snapshot(path) },
    "@/lib/offline-bookings": { readCustomerBooking: (_user, path) => new Promise(resolve => requests.push({ path, resolve })) },
  });
  const render = () => { h.reset(); const tree = nodes(app.CustomerDashboard({})); h.effects(); return tree; };
  const toolbar = tree => tree.find(node => node.type === "BookingToolbar");
  let tree = render();
  assert(!text(tree).includes("Saved · updated"));
  await flush();
  toolbar(tree).props.onTab("active");
  tree = render();
  assert.equal(toolbar(tree).props.tab, "active");
  assert.equal(typeof toolbar(tree).props.onBook, "function");
  assert.equal(tree.find(node => node.type === "BookingEmptyState").props.offline, false);
  assert(!tree.some(node => node.type === "BookingHistoryRow" || node.type === "CustomerBookingCard"));
  assert(!text(tree).includes("Saved · updated"));
  await flush();
  toolbar(tree).props.onTab("history");
  tree = render();
  assert(tree.some(node => node.type === "BookingHistoryRow" && node.props.booking === booking));
  assert(!text(tree).includes("Saved · updated"));
  await flush();
  requests[1].resolve({ ...snapshot(requests[1].path), cached: false });
  await flush();
  assert(render().some(node => node.type === "BookingHistoryRow"));
  requests[2].resolve({ ...snapshot(requests[2].path), cached: true });
  await flush();
  assert.match(text(render()), /Saved · updated/);
  requests[0].resolve({ ...snapshot(requests[0].path), cached: false });
  await flush();
  assert.match(text(render()), /Saved · updated/);
});

test("an empty cached list keeps the active empty state until a refresh actually needs the cache", async () => {
  const h = hooks();
  const snapshot = { data: { bookings: [], nextCursor: null }, savedAt: Date.now() };
  let finish;
  const app = load(h, {
    "@/lib/offline-data": { readSnapshot: () => snapshot },
    "@/lib/offline-bookings": { readCustomerBooking: () => new Promise(resolve => { finish = resolve; }) },
  });
  app.store.bookingsTab = "active";
  const render = () => {
    h.reset();
    const tree = nodes(app.CustomerDashboard({ bookingType: "DELIVERY" }));
    h.effects();
    return tree.find(node => node.type === "BookingEmptyState");
  };
  assert.equal(render().props.offline, false);
  await flush();
  assert.equal(render().props.offline, false);

  finish({ ...snapshot, cached: true });
  await flush();
  assert.equal(render().props.offline, true);
});

test("completed history loads full proof details before opening the proof view", async () => {
  let finish;
  const app = await dashboard(() => new Promise(resolve => { finish = resolve; }));
  app.render().find(n => n.type === "BookingHistoryRow").props.onOpen();
  let tree = app.render();
  assert.equal(tree.find(n => n.type === "BookingHistoryRow").props.opening, true);
  assert.match(text(tree), /Loading delivery proof/);
  assert(!tree.some(n => n.type?.name === "TrackingView"));
  const full = { ...booking, deliveryProofs: [{ id: "photo", proofType: "PHOTO", photoUrl: "/api/bookings/delivery-1/proof/photo/photo" }] };
  finish({ data: { booking: full }, cached: false }); await flush(); tree = app.render();
  assert.deepEqual(app.requests.map(r => r.path), ["/api/bookings?filter=history&type=DELIVERY", "/api/bookings/delivery-1"]);
  assert.match(text(tree), /Delivery completed/);
  assert(!tree.some(n => n.type === "BookingSummary"));
  assert.equal(tree.find(n => n.props?.booking === full).props.booking.deliveryProofs[0].photoUrl, full.deliveryProofs[0].photoUrl);
});

test("failed proof loading keeps history available and offers a retry", async () => {
  let fail = true;
  const app = await dashboard(() => fail ? Promise.reject(Error("Connection interrupted")) : Promise.resolve({ data: { booking }, cached: false }));
  app.render().find(n => n.type === "BookingHistoryRow").props.onOpen(); await flush();
  let tree = app.render();
  assert.equal(tree.find(n => n.type === "BookingHistoryRow").props.opening, false);
  const retry = tree.find(n => n.type === "RequestError"); assert.match(retry.props.message, /Connection interrupted/);
  fail = false; retry.props.onRetry(); await flush(); tree = app.render();
  assert.match(text(tree), /Delivery completed/);
  assert.equal(app.requests.filter(r => !r.path.includes("?")).length, 2);
});

test("leaving history aborts proof loading and ignores a late response", async () => {
  let finish;
  const app = await dashboard(() => new Promise(resolve => { finish = resolve; }));
  app.render().find(n => n.type === "BookingHistoryRow").props.onOpen();
  const request = app.requests.at(-1);
  app.store.bookingsTab = "active"; app.render();
  assert.equal(request.signal.aborted, true);
  finish({ data: { booking }, cached: false }); await flush();
  assert(!text(app.render()).includes("Delivery completed"));
});

test("completed delivery leads with parcel receipt and keeps proof, route, and payment secondary", () => {
  const h = hooks(), app = load(h);
  const tree = nodes(app.TrackingView({ booking, onClose() {}, onUpdated() {} }));
  const layout = tree.find(n => n.type === "BookingActions").props.completedDelivery;
  const details = nodes(layout.details);
  assert.equal(layout.receipt.type, "DeliveryReceipt");
  const sections = details.filter(n => n.type === "details");
  const [proof, route] = sections;
  assert(!proof.props.open);
  assert.equal(route.props.open, false);
  assert(!text(tree).includes("Back to bookings"));
  assert.match(text(details), /No delivery photo/);
  assert(!details.some(n => n.type === "DeliveryPhotoPreview"));
  assert(!details.some(n => n.type === "LiveTrackingMap"));
  route.props.onToggle({ currentTarget: { open: true } }); h.reset();
  const expanded = app.TrackingView({ booking, onClose() {}, onUpdated() {} });
  assert.equal(nodes(expanded.props.completedDelivery.details).find(n => n.type === "LiveTrackingMap").props.showLiveStatus, false);
  h.reset();
  const active = nodes(app.TrackingView({ booking: { ...booking, status: "IN_TRANSIT" }, onClose() {}, onUpdated() {} }));
  assert.equal(active.find(n => n.type === "BookingTimeline").props.compact, true);
  assert.equal(active.find(n => n.type === "BookingTimeline").props.showStages, false);
  assert(!active.find(n => n.type === "details").props.open);
  assert.equal(active.find(n => n.type === "LiveTrackingMap").props.showLiveStatus, true);
});
