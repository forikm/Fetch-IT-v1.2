import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function harness() {
  const effects = [], refs = [], listeners = new Map();
  let index = 0, nextTimer = 0, now = 0;
  const intervals = new Map(), timeouts = new Map();
  const react = {
    useState(initial) { const slot = index++; refs[slot] ??= { current: initial }; return [refs[slot].current, next => { refs[slot].current = typeof next === 'function' ? next(refs[slot].current) : next; }]; },
    useRef(initial) { const slot = index++; return refs[slot] ??= { current: initial }; },
    useEffect(run, deps) {
      const slot = index++;
      if (effects[slot] && deps.every((dep, i) => dep === effects[slot].deps[i])) return;
      effects[slot]?.cleanup?.();
      effects[slot] = { deps, cleanup: run() };
    },
  };
  const surface = {
    visibilityState: "visible",
    addEventListener(name, fn) { listeners.set(name, fn); },
    removeEventListener(name) { listeners.delete(name); },
  };
  const exports = {};
  const source = ts.transpileModule(readFileSync(new URL("../src/hooks/use-visible-poll.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(source, {
    exports, require: () => react, window: surface, document: surface,
    navigator: { onLine: true }, AbortController, Date: { now: () => now },
    setInterval(fn, ms) { const id = ++nextTimer; intervals.set(id, { fn, ms }); return id; },
    clearInterval(id) { intervals.delete(id); },
    setTimeout(fn) { const id = ++nextTimer; timeouts.set(id, fn); return id; },
    clearTimeout(id) { timeouts.delete(id); },
  });
  return {
    render(poll, key = "booking-1", refreshEvent) { index = 0; exports.useVisiblePoll(key, poll, 3000, true, refreshEvent); },
    tick() { for (const timer of intervals.values()) timer.fn(); },
    advance(ms) { now += ms; this.tick(); },
    unmount() { effects.forEach((effect) => effect?.cleanup?.()); },
    surface, listeners, intervals,
  };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("polling starts immediately, runs every three seconds and uses a new callback without restarting", async () => {
  const h = harness(); let first = 0, second = 0;
  h.render(async () => { first++; }); await flush();
  const timer = [...h.intervals.keys()][0];
  assert.equal(first, 1);
  assert.equal(h.intervals.get(timer).ms, 3000);
  h.render(async () => { second++; });
  assert.equal([...h.intervals.keys()][0], timer);
  h.tick(); await flush(); assert.equal(second, 1);
  h.unmount();
});

test("slow requests do not overlap and unmount aborts the active request", async () => {
  const h = harness(); let calls = 0, signal;
  h.render(async (current) => { calls++; signal = current; await new Promise(() => {}); });
  h.tick(); h.tick(); assert.equal(calls, 1);
  h.unmount(); assert.equal(signal.aborted, true); assert.equal(h.intervals.size, 0);
});

test("hidden pages pause checks and returning to the page refreshes immediately", async () => {
  const h = harness(); let calls = 0;
  h.surface.visibilityState = "hidden";
  h.render(async () => { calls++; }); h.tick(); assert.equal(calls, 0);
  h.surface.visibilityState = "visible";
  h.listeners.get("visibilitychange")(); await flush(); assert.equal(calls, 1);
  h.unmount(); assert.equal(h.listeners.size, 0);
});

test("idle polling waits thirty seconds and focus refreshes immediately", async () => {
  const h = harness(); let calls = 0;
  h.render(async () => { calls++; return 30000; }); await flush();
  h.advance(27000); await flush(); assert.equal(calls, 1);
  h.advance(3000); await flush(); assert.equal(calls, 2);
  h.listeners.get("focus")(); await flush(); assert.equal(calls, 3);
  h.unmount();
});

test("errors back off, online resumes immediately and success restores normal polling", async () => {
  const h = harness(); let calls = 0, failing = true;
  h.render(async () => { calls++; if (failing) throw new Error("offline"); }); await flush();
  h.advance(3000); await flush(); assert.equal(calls, 1);
  h.advance(3000); await flush(); assert.equal(calls, 2);
  h.advance(9000); await flush(); assert.equal(calls, 2);
  h.advance(3000); await flush(); assert.equal(calls, 3);
  failing = false; h.listeners.get("online")(); await flush(); assert.equal(calls, 4);
  h.advance(3000); await flush(); assert.equal(calls, 5);
  h.unmount();
});

test("a booking event wakes idle polling and queues a single refresh during an in-flight request", async () => {
  const h = harness();
  const event = "fetchit:customer-booking-refresh";
  let calls = 0, release;
  h.render(async () => {
    calls++;
    if (calls === 2) await new Promise(resolve => { release = resolve; });
    return 30000;
  }, "bookings", event);
  await flush();
  h.advance(3000);
  assert.equal(calls, 1);
  h.listeners.get(event)();
  assert.equal(calls, 2);
  h.listeners.get(event)();
  h.listeners.get(event)();
  assert.equal(calls, 2);
  release();
  await flush();
  assert.equal(calls, 3);
  h.unmount();
  assert.equal(h.listeners.has(event), false);
});
