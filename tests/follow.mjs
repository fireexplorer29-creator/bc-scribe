// FOLLOW-UP TRAFFIC: after an alert on a system, an address line on that system (or any state police line
// with a place) is bundled at once and marked urgent, even off the CONTEXT_EVERY_MINUTES tick.
import assert from "assert";
import { DatabaseSync } from "node:sqlite";
const W = (await import("./worker.mjs")).default;
const sq = new DatabaseSync(":memory:");
function stmt(sql, args = []) { return { bind: (...a) => stmt(sql, a), _sql: sql, _args: args,
  async first() { const s = sq.prepare(sql); return (/RETURNING|^\s*SELECT/i.test(sql) ? s.get(...args) : (s.run(...args), null)) ?? null; },
  async all() { return { results: sq.prepare(sql).all(...args) }; }, async run() { sq.prepare(sql).run(...args); return {}; } }; }
const DB = { prepare: (sql) => stmt(sql), async batch(list) { for (const s of list) sq.prepare(s._sql).run(...s._args); return []; } };
const kv = new Map();
const SEEN = { async get(k) { return kv.get(k) ?? null; }, async put(k, v) { kv.set(k, String(v)); }, async delete(k) { kv.delete(k); }, async list() { return { keys: [] }; } };
let calls = [];
const now = Date.now();
globalThis.fetch = async (u) => {
  u = String(u);
  if (u.includes("/api/public/v1/transcripts")) return new Response(JSON.stringify({ results: calls }), { status: 200 });
  return new Response("no", { status: 500 });
};
// CONTEXT_EVERY_MINUTES huge: only urgent lines can bundle.
const env = { DB, SEEN, MCP_SECRET: "s", TLR_SECRET: "t", TLR_HOST: "https://tlr", TLR_API_KEY: "k",
  POLL: "on", CONTEXT: "on", POLL_KEYWORDS: "heavy smoke,collision", STREETS: "off", CONTEXT_EVERY_MINUTES: "100000", NOTIFY: "off", WEATHER: "off", CLEANUP: "off" };
const run = async () => { await new Promise((res) => { const p = []; W.scheduled({}, env, { waitUntil: (x) => p.push(x) }); Promise.all(p).then(res); }); };
const items = () => sq.prepare("SELECT kind, urgent, body FROM items").all();

// The fire page (keyword) becomes an alert and marks the system.
calls = [{ callId: 1, timestamp: now - 3 * 60000, talkgroupLabel: "FIRE", systemLabel: "Pike KY", transcript: "BELFRY FIRE SINGLE VEHICLE COLLISION IN FRONT OF THE DOLLAR STORE" }];
await run();
assert.equal(items().filter((i) => i.kind === "alert").length, 1);
assert.ok(JSON.parse(kv.get("ctx:alertSys"))["pike ky"]);

// Routine line on the same system: not bundled (not a bundle minute).
calls.push({ callId: 2, timestamp: now - 2 * 60000, talkgroupLabel: "EMS", systemLabel: "Pike KY", transcript: "MEDIC 5 IS GOING TO BE BACK IN SERVICE AT THE STATION NOW" });
await run();
assert.equal(items().filter((i) => i.kind === "context").length, 0);

// The EMS page with the address: bundled now, urgent.
calls.push({ callId: 3, timestamp: now - 1 * 60000, talkgroupLabel: "EMS", systemLabel: "Pike KY", transcript: "MEDIC 5 RESPOND 45 CANEY DRIVE ON US 23 IN FRONT OF THE STORE UNKNOWN INJURIES" });
await run();
let ctx = items().filter((i) => i.kind === "context");
assert.equal(ctx.length, 1); assert.equal(ctx[0].urgent, 1); assert.match(ctx[0].body, /45 CANEY DRIVE/);

// A state police line with a route and place: bundled too, whatever its system had.
calls.push({ callId: 4, timestamp: now - 30000, talkgroupLabel: "KSP09B", systemLabel: "Kentucky State Police", transcript: "POST 9 UNIT 512 ENROUTE TO US 119 AT THE DOLLAR GENERAL IN BELFRY FOR THE WRECK" });
await run();
ctx = items().filter((i) => i.kind === "context");
assert.equal(ctx.length, 2); assert.match(ctx[1].body, /US 119/);

// Off: CONTEXT_FOLLOW_MINUTES=0.
env.CONTEXT_FOLLOW_MINUTES = "0";
calls.push({ callId: 5, timestamp: now - 20000, talkgroupLabel: "EMS", systemLabel: "Pike KY", transcript: "MEDIC 6 RESPOND 120 MAIN STREET PIKEVILLE FOR A FALL VICTIM" });
await run();
assert.equal(items().filter((i) => i.kind === "context").length, 2);
console.log("follow ok");
