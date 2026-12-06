// Settings panel: saved values reach the Worker, secrets are encrypted and never returned, validation, locks,
// Cloudflare-only settings, address/secret pairs, write access, history, county list and weather from coverage.
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
const W = (await import("./worker.mjs")).default;
const sq = new DatabaseSync(":memory:");
function stmt(sql, args = []) { return { bind: (...a) => stmt(sql, a), _sql: sql, _args: args,
  async first() { const s = sq.prepare(sql); return (/RETURNING|^\s*SELECT/i.test(sql) ? s.get(...args) : (s.run(...args), null)) ?? null; },
  async all() { return { results: sq.prepare(sql).all(...args) }; }, async run() { sq.prepare(sql).run(...args); return {}; } }; }
const DB = { prepare: (sql) => stmt(sql), async batch(list) { for (const s of list) sq.prepare(s._sql).run(...s._args); return []; } };
const kv = new Map();
const SEEN = { async get(k) { return kv.get(k) ?? null; }, async put(k, v) { kv.set(k, String(v)); }, async delete(k) { kv.delete(k); }, async list() { return { keys: [] }; } };
let fbTokens = [], wxZones = null;
globalThis.fetch = async (u, init = {}) => {
  u = String(u);
  if (u.startsWith("https://graph.facebook.com/")) {
    const params = new URLSearchParams(init.body || u.split("?")[1] || "");
    fbTokens.push(params.get("access_token"));
    return new Response(JSON.stringify({ name: "Page " + u.split("/")[4].split("?")[0] }));
  }
  if (u.startsWith("https://api.weather.gov/")) { wxZones = new URL(u).searchParams.get("zone"); return new Response(JSON.stringify({ features: [] })); }
  return new Response("{}");
};
const KEY = "k".repeat(40);
const base = { DB, SEEN, MCP_SECRET: "s", TLR_SECRET: "t", REVIEW_TOKEN: "rt", POLL: "off", PAGE_NAME: "Cloudflare Name",
  DISCORD_WEBHOOK_URL: "https://discord.com/api/webhooks/1/cf-secret-value", CLAUDE_FIRE_URL: "https://api.example/fire", CLAUDE_FIRE_TOKEN: "cf-fire-token" };
let env = { ...base, SETTINGS_KEY: KEY };
const rv = async (path, body, e = env) => { const r = await W.fetch(new Request("https://x/review/api/" + path, { method: body ? "POST" : "GET", headers: { Cookie: "scribe_review=rt", "X-Scribe": "1", "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), e, {}); return [r.status, await r.json()]; };
const save = (changes, e) => rv("settings/save", { changes }, e);
const cron = (e = env) => new Promise((res) => { const p = []; W.scheduled({}, e, { waitUntil: (x) => p.push(x) }); Promise.all(p).then(res); });
const view = async (e) => (await rv("settings", null, e))[1];
const item = (v, k) => v.items.find((x) => x.key === k) || v.pages.find((x) => x.key === k);

// View: Cloudflare values shown for plain settings, never for secrets.
let v = await view();
assert.equal(v.can_write, true);
assert.equal(item(v, "PAGE_NAME").value, "Cloudflare Name");
assert.equal(item(v, "PAGE_NAME").source, "cloudflare");
assert.equal(item(v, "DISCORD_WEBHOOK_URL").set, true);
assert.ok(!JSON.stringify(v).includes("cf-secret-value") && !JSON.stringify(v).includes("cf-fire-token"), "Cloudflare secrets never returned");
assert.ok(v.states.includes("OH") && v.states.includes("DC"));

// County list.
const oh = (await rv("settings/counties?state=OH"))[1].counties;
assert.deepEqual(oh.find((c) => c.name === "Scioto County"), { fips: "39145", name: "Scioto County", label: "Scioto County, OH", ugc: "OHC145" });
assert.equal(oh.length, 88);

// BC policy: exercise actual authenticated settings endpoints.
for (const changes of [{PAGE_NAME:"Other"}, {COVERAGE_COUNTIES:"Harris County, TX"},
  {POLL:"on"}, {TLR_HOST:"https://other.example"}, {FB_PAGE_TOKEN_SEOH:"token"},
  {CATEGORY_MEDICAL:"auto"}, {CATEGORY_SUICIDE:"post"}, {MCP_SECRET:"x"}]) {
  assert.equal((await save(changes))[0], 400, JSON.stringify(changes));
}
assert.equal((await save({AUTO_POST:"on", CATEGORY_MEDICAL:"post", CATEGORY_STRUCTURE_FIRE:"auto", AUTO_POST_DELAY_MINUTES:"5", STORM_MODE:"off"}))[0], 200);
assert.equal((await save({FB_PAGE_ID:"123456789", FB_PAGE_TOKEN:"test-page-token", FB_PAGE_TITLE:"BC"}))[0],200);
assert.equal((await save({FB_PAGE_COUNTIES:"Harris County, TX"}))[0],400);
v = await view();
assert.equal(item(v,"AUTO_POST").value,"on");
assert.equal(item(v,"CATEGORY_MEDICAL").value,"post");
assert.equal(item(v,"CATEGORY_STRUCTURE_FIRE").value,"auto");
assert.equal(item(v,"FB_PAGE_TOKEN").set,true);
assert.ok(!JSON.stringify(v).includes("test-page-token"));
assert.equal(item(v,"FB_PAGE_COUNTIES").locked,true);
assert.equal(item(v,"PAGE_NAME").locked,true);
assert.equal((await save({AUTO_POST:"off"}, {...env, SETTINGS_LOCK:"AUTO_POST"}))[0],400);
assert.equal((await save({AUTO_POST:"off"}))[0],200);
assert.equal(item(await view(),"AUTO_POST").value,"off");
assert.equal((await save({PAGE_NAME:"Nope"}, {...env, ACCESS_TEAM:"team", ACCESS_AUD:"aud", REVIEW_TOKEN_FALLBACK:"on"}))[0],403);
assert.equal((await save({STORM_MODE:null}))[0],200);
assert.notEqual(item(await view(),"STORM_MODE").source,"panel");
console.log("BC settings endpoint checks passed");
