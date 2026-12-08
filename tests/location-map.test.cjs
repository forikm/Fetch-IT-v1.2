const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const ts = require("typescript");

const { outputText } = ts.transpileModule(readFileSync("src/components/fetchit/shared/location-map.tsx", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
});
const pickup = { lat: 16.025, lng: 120.228, label: "Town Plaza" };
const dropoff = { lat: 16.032, lng: 120.235, label: "Capitol" };
const flush = () => new Promise(resolve => setImmediate(resolve));

function createFixture() {
  const slots = [];
  const effects = new Map(), listeners = new Map(), attributions = new Set(["OpenStreetMap"]);
  const calls = [];
  let queue = [], index = 0, tileReady, center, zoom;
  const container = {
    clientWidth: 390, clientHeight: 260,
    addEventListener(name, listener) { listeners.set(name, listener); },
    removeEventListener(name) { listeners.delete(name); },
  };
  const map = {
    getContainer: () => container,
    getCenter: () => center,
    getZoom: () => zoom,
    setView(point, level) { center = point; zoom = level; calls.push({ type: "center", point, zoom }); return map; },
    fitBounds(points) { calls.push({ type: "fit", points }); },
    invalidateSize() {},
    zoomControl: { remove() { assert.fail("Preview removed the zoom control"); } },
    dragging: { disable() { assert.fail("Preview disabled panning"); } },
    attributionControl: {
      addAttribution(label) { assert(!attributions.has(label)); attributions.add(label); },
      removeAttribution(label) { attributions.delete(label); },
    },
  };
  const leaflet = {
    latLngBounds: points => points,
    point: (x, y) => [x, y],
    polyline: () => ({ addTo() { return this; }, getElement: () => null, remove() {} }),
  };
  const React = {
    useRef(initial) { const slot = index++; return slots[slot] ??= { current: initial }; },
    useState(initial) {
      const slot = index++;
      if (!(slot in slots)) slots[slot] = initial;
      return [slots[slot], next => { slots[slot] = next; }];
    },
    useMemo: callback => callback(),
    useEffect(callback, dependencies) {
      const slot = index++;
      const old = effects.get(slot);
      if (!old || dependencies.some((value, position) => !Object.is(value, old.dependencies[position]))) queue.push(() => {
        old?.cleanup?.();
        effects.set(slot, { dependencies, cleanup: callback() });
      });
    },
  };
  const deps = {
    react: React,
    "react/jsx-runtime": {
      jsx: (type, props) => ({ type, props }),
      jsxs: (type, props) => ({ type, props }),
    },
    "@/lib/customer-map": {
      loadLeaflet: async () => leaflet,
      createCustomerMap(_leaflet, _element, start, level) {
        center = start;
        zoom = level;
        calls.push({ type: "created", start, zoom: level });
        return { map, tiles: { once(_event, handler) { tileReady = handler; } }, dispose() {} };
      },
      addEndpointMarker(_leaflet, _map, point, title, _color, letter) {
        calls.push({ type: "marker", point, title, letter });
        return { bindTooltip() { return this; }, remove() { calls.push({ type: "removed", title }); } };
      },
      attachTrackpadZoom() { calls.push({ type: "zoom" }); return () => {}; },
    },
    "@/lib/geoapify": { DEFAULT_MAP_CENTER: { lat: 16, lng: 120 } },
    "@/hooks/use-service-area": { useServiceArea: () => ({ area: null }) },
    "@/lib/utils": { cn: () => "" },
    "./location-map.module.css": { default: {} },
  };
  const exports = {};
  new Function("exports", "require", "window", "document", outputText)(exports, name => deps[name] ?? {}, {
    matchMedia: () => ({ matches: false }), setTimeout: () => 1, clearTimeout() {},
  }, { createElement: () => ({}) });
  async function render(props) {
    index = 0;
    const tree = exports.LocationMap({ lat: null, lng: null, onConfirm() {}, ...props });
    const assignRef = node => {
      if (Array.isArray(node)) return node.forEach(assignRef);
      if (!node || typeof node !== "object") return;
      if (node.props?.ref) node.props.ref.current = container;
      assignRef(node.props?.children);
    };
    assignRef(tree);
    queue.forEach(run => run());
    queue = [];
    await flush();
    return tree;
  }
  async function mount(props) {
    await render(props);
    tileReady();
    return render(props);
  }
  return { calls, listeners, attributions, mount, render, chooseZoom: (level) => { zoom = level; } };
}

test("an empty drop-off picker starts at pickup and keeps a labeled pickup marker when the drop-off changes", async () => {
  const map = createFixture();
  await map.mount({ pickupReference: pickup });
  assert.deepEqual(map.calls[0], { type: "created", start: pickup, zoom: 16 });
  assert.deepEqual(map.calls.find(call => call.type === "marker"), {
    type: "marker", point: { lat: pickup.lat, lng: pickup.lng }, title: "Pickup", letter: "A",
  });
  await map.render({ pickupReference: pickup, lat: dropoff.lat, lng: dropoff.lng });
  assert.deepEqual(map.calls.findLast(call => call.type === "center").point, { lat: dropoff.lat, lng: dropoff.lng });
  assert.equal(map.calls.filter(call => call.type === "marker").length, 1);
  assert.equal(map.calls.some(call => call.type === "removed"), false);
});

test("confirming pickup retains the existing map and zoom before choosing drop-off", async () => {
  const map = createFixture();
  const confirmations = [];
  let confirm;
  await map.mount({
    lat: pickup.lat, lng: pickup.lng, selectedLabel: pickup.label, confirmLabel: "Use this pickup",
    onConfirm: (place, zoom) => confirmations.push({ place, zoom }),
    renderPickerPanel: panel => { confirm = panel.confirmButton; return null; },
  });
  map.chooseZoom(12.5);
  await confirm.props.onClick();
  assert.deepEqual(confirmations, [{ place: pickup, zoom: 12.5 }]);

  await map.render({ pickupReference: pickup, confirmLabel: "Use this drop-off", previewDropoffAddress: true, initialZoom: 12.5 });
  assert.equal(map.calls.filter(call => call.type === "created").length, 1);
  assert(!map.calls.some(call => call.type === "center"), "the confirmed pickup was already centered");

  await map.render({ pickupReference: pickup, lat: dropoff.lat, lng: dropoff.lng, confirmLabel: "Use this drop-off", initialZoom: 12.5 });
  assert.deepEqual(map.calls.findLast(call => call.type === "center"), {
    type: "center", point: { lat: dropoff.lat, lng: dropoff.lng }, zoom: 12.5,
  });
});

test("a newly opened drop-off picker starts at the zoom saved from pickup", async () => {
  const map = createFixture();
  await map.mount({ pickupReference: pickup, initialZoom: 14.5 });
  assert.deepEqual(map.calls[0], { type: "created", start: pickup, zoom: 14.5 });
});

test("route preview keeps zoom enabled and preserves the view when directions arrive after map interaction", async () => {
  const map = createFixture();
  const routePreview = { pickup, dropoff };
  await map.mount({ routePreview });
  assert.equal(map.calls.filter(call => call.type === "zoom").length, 1);
  assert.equal(map.calls.filter(call => call.type === "fit").length, 1);
  map.listeners.get("pointerdown")();
  await map.render({ routePreview, roadPath: [pickup, dropoff] });
  assert.equal(map.calls.filter(call => call.type === "fit").length, 1);
  assert.equal([...map.attributions].filter(label => label.includes("OpenStreetMap")).length, 1);
  assert.equal([...map.attributions].filter(label => label.includes("openrouteservice.org")).length, 1);
  await map.render({ pickupReference: pickup });
  assert.deepEqual([...map.attributions], ["OpenStreetMap"]);
});

test("late directions leave the preview camera and endpoint markers in place", async () => {
  const map = createFixture();
  const routePreview = { pickup, dropoff };
  await map.mount({ routePreview });
  assert.equal(map.calls.filter(call => call.type === "fit").length, 1);
  assert.equal(map.calls.filter(call => call.type === "marker").length, 2);

  const detour = { lat: 16.045, lng: 120.245 };
  await map.render({ routePreview, roadPath: [pickup, detour, dropoff] });
  assert.equal(map.calls.filter(call => call.type === "fit").length, 1);
  assert.equal(map.calls.filter(call => call.type === "marker").length, 2);
  assert.equal(map.calls.some(call => call.type === "removed"), false);
  assert.equal([...map.attributions].filter(label => label.includes("openrouteservice.org")).length, 1);
});
