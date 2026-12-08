/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const source = ts.transpileModule(fs.readFileSync("src/lib/geoapify.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText;

function fixture(fetch, key = "fixture") {
  const exports = {};
  new Function("exports", "fetch", "process", source)(
    exports, fetch, { env: { NEXT_PUBLIC_GEOAPIFY_API_KEY: key } },
  );
  return exports;
}

test("autocomplete keeps the existing saved-place coordinate format and filters to the Philippines", async () => {
  const app = fixture(async request => {
    const url = new URL(request);
    assert.equal(url.pathname, "/v1/geocode/autocomplete");
    assert.equal(url.searchParams.get("filter"), "countrycode:ph");
    assert.equal(url.searchParams.get("text"), "SM City Urdaneta");
    return Response.json({ results: [
      { formatted: "SM City Urdaneta", lat: 15.98, lon: 120.57 },
      { formatted: "Incomplete result", lat: 15.98 },
    ] });
  });
  const result = await app.searchAddresses("SM City Urdaneta", new AbortController().signal);
  assert.deepEqual(result, [{ label: "SM City Urdaneta", lat: 15.98, lng: 120.57 }]);
});

test("reverse lookup tolerates empty results and missing configuration", async () => {
  const point = { lat: 16.0206, lng: 120.2321 };
  const app = fixture(async request => {
    const url = new URL(request);
    assert.equal(url.pathname, "/v1/geocode/reverse");
    assert.equal(url.searchParams.get("lat"), String(point.lat));
    assert.equal(url.searchParams.get("lon"), String(point.lng));
    return Response.json({ results: [] });
  });
  assert.equal(await app.reverseGeocode(point), null);
  const unconfigured = fixture(() => assert.fail("Request made without a key"), "");
  assert.equal(await unconfigured.reverseGeocode(point), null);
  assert.equal(unconfigured.pinnedLocation(point), "Pinned location (16.0206, 120.2321)");
});
