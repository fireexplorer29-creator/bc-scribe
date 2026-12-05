// /locate given a point (lat/lon, no q): what is there (community, city or village, Ohio township, county), from
// faked Mapbox and Census answers. The font, logo and wasm imports are stubbed: nothing is drawn.
import assert from "node:assert/strict";
import { register } from "node:module";
register("data:text/javascript," + encodeURIComponent(`
export async function load(url, ctx, next) {
  if (/\\.(ttf|png|wasm)$/.test(url)) return { format: "module", source: "export default new Uint8Array(0);", shortCircuit: true };
  return next(url, ctx);
}`));
const { default: worker } = await import("../src/index.js");
const env = { IMAGE_KEY: "test-key", MAPBOX_TOKEN: "pk.TEST" };
async function sign(params) {
  const canon = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.IMAGE_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(canon)))].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 40);
}
let mapbox, census;
const calls = [];
globalThis.fetch = async (u) => {
  u = new URL(String(u));
  calls.push(u.hostname);
  const body = u.hostname === "api.mapbox.com" ? mapbox : u.hostname === "geocoding.geo.census.gov" ? census : null;
  return body ? new Response(JSON.stringify(body)) : new Response("no", { status: 500 });
};
async function locate(q) {
  const p = new URLSearchParams(q);
  p.set("sig", await sign(p));
  const r = await worker.fetch(new Request("https://img.test/locate?" + p), env, {});
  return { status: r.status, body: await r.json().catch(() => null) };
}
const geo = (inc, sub, county) => ({ result: { geographies: {
  "Incorporated Places": inc ? [{ BASENAME: inc, NAME: inc + " village" }] : [],
  "County Subdivisions": sub ? [{ BASENAME: sub.split(" ")[0], NAME: sub }] : [],
  Counties: [{ NAME: county }] } } });

// Inside a village, in a township.
mapbox = { features: [{ properties: { feature_type: "place", name: "Sampleville", context: { region: { region_code: "oh" } } } }] };
census = geo("Sampleville", "Green township", "Scioto County");
let r = await locate({ lat: "38.7", lon: "-83.0", l3: "Sampleville, Scioto Co, OH" });
assert.equal(r.status, 200);
assert.deepEqual([r.body.reverse, r.body.incorporated, r.body.community, r.body.township, r.body.county, r.body.st, r.body.in_county],
  [true, "Sampleville", "Sampleville", "Green Township", "Scioto County", "OH", true]);
assert.deepEqual(calls.sort(), ["api.mapbox.com", "geocoding.geo.census.gov"]);

// Outside any town: the community on the map; a WV magisterial district is not a township.
mapbox = { features: [{ properties: { feature_type: "locality", name: "Sample Hollow", context: { place: { name: "Postville" }, region: { region_code: "WV" } } } }] };
census = geo(null, "District 2", "McDowell County");
r = await locate({ lat: "37.4", lon: "-81.5", l3: "McDowell Co, WV" });
assert.deepEqual([r.body.incorporated, r.body.community, r.body.township, r.body.in_county], ["", "Sample Hollow", "", true]);

// The point is in another county.
r = await locate({ lat: "37.4", lon: "-81.5", l3: "Wyoming Co, WV" });
assert.equal(r.body.in_county, false);

// Both services down: an empty answer, not an error.
mapbox = census = null;
r = await locate({ lat: "37.4", lon: "-81.5" });
assert.deepEqual([r.status, r.body.reverse, r.body.community, r.body.county], [200, true, "", ""]);

// Bad input and a bad signature.
assert.equal((await locate({ lat: "abc", lon: "-81.5" })).status, 400);
assert.equal((await locate({})).status, 400);
const bad = await worker.fetch(new Request("https://img.test/locate?lat=37.4&lon=-81.5&sig=0000"), env, {});
assert.equal(bad.status, 403);
console.log("locate ok");
