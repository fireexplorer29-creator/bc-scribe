// FIXED-TIME RUNS: WAKE_FIXED_MINUTES wakes only on clock slots (one run per slot), urgent alerts
// still wake within WAKE_FIXED_URGENT_MINUTES, and the short-run chain waits for the next slot.
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
const W = (await import("./worker.mjs")).default;
const sq = new DatabaseSync(":memory:");
function stmt(sql, args = []) { return { bind: (...a) => stmt(sql, a), _sql: sql, _args: args,
  async first() { const s = sq.prepare(sql); return (/RETURNING|^\s*SELECT/i.test(sql) ? s.get(...args) : (s.run(...args), null)) ?? null; },
  async all() { return { results: sq.prepare(sql).all(...args) }; }, async run() { sq.prepare(sql).run(...args); return { success: true }; } }; }
const DB = { prepare: (s) => stmt(s), async batch(l) { const o = []; for (const s of l) { if (/RETURNING|^\s*SELECT/i.test(s._sql)) o.push({ results: sq.prepare(s._sql).all(...s._args) }); else { sq.prepare(s._sql).run(...s._args); o.push({ success: true }); } } return o; } };
const kv = new Map();
const SEEN = { async list({ prefix = "" } = {}) { return { keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; }, async get(k) { return kv.get(k) ?? null; }, async put(k, v) { kv.set(k, String(v)); }, async delete(k) { kv.delete(k); } };
const env = { DB, SEEN, TLR_SECRET: "t", MCP_SECRET: "s3cret", CLAUDE_FIRE_URL: "https://fire/x", CLAUDE_FIRE_TOKEN: "k", WAKE_FIXED_MINUTES: "15", STREETS: "off" };
let fires = 0; globalThis.fetch = async (u) => { if (String(u).startsWith("https://fire")) { fires++; return new Response("{}", { status: 200 }); } throw new Error("net " + u); };
const slot = 15 * 60000;
let now = Math.floor(Date.now() / slot) * slot + 2 * 60000; // 2 minutes into a slot
Date.now = () => now;
// the last wake, in both stores the Worker keeps it in (D1 lock, KV copy)
const lastWake = (t) => { kv.set("wake:last", String(t)); sq.exec("CREATE TABLE IF NOT EXISTS wake (id INTEGER PRIMARY KEY, last INTEGER NOT NULL)"); sq.prepare("INSERT OR REPLACE INTO wake (id, last) VALUES (1, ?)").run(t); };
lastWake(now - 60000); // already woke in this slot
const post = async (id, text) => { await W.fetch(new Request("https://x/", { method: "POST", headers: { "X-Webhook-Secret": "t", "content-type": "application/json" }, body: JSON.stringify({ message: "Boyd / Fire", transcription: text, timestamp: now, metadata: { callId: id, talkgroupLabel: "Fire" } }) }), env, { waitUntil: (p) => p }); await new Promise((r) => setTimeout(r, 50)); };
const done = () => kv.set("run:done", String(now + 1));
const flush = async () => { await W.scheduled({}, { ...env, POLL: "off" }, { waitUntil: (p) => p }); await new Promise((r) => setTimeout(r, 80)); };

await post(1, "CAR VS DEER NO INJURIES");
assert.equal(fires, 0, "routine alert waits for the next slot");
assert.ok(kv.get("wake:pending"), "wake is batched");
now += 5 * 60000; await flush();
assert.equal(fires, 0, "still mid-slot");
now = Math.floor(now / slot) * slot + slot + 30000; await flush();
assert.equal(fires, 1, "fires at the slot");
done();
now += 60000; await post(2, "MVA ROUTE 60");
await flush();
assert.equal(fires, 1, "second routine alert in the same slot waits");

// Urgent alert still goes within WAKE_FIXED_URGENT_MINUTES (3).
now += 3 * 60000; await post(3, "STRUCTURE FIRE 1200 WINCHESTER");
assert.equal(fires, 2, "urgent alert wakes within 3 minutes");
done();

// Short-run chain waits for the next slot.
const call = async (method, params, id = 1) => { const res = await W.fetch(new Request("https://x/mcp/s3cret", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) }), env, {}); return res.status === 202 ? null : await res.json(); };
await call("initialize", { protocolVersion: "2025-06-18" });
await call("tools/call", { name: "get_work", arguments: {} });
sq.prepare("UPDATE items SET status = 'new', created_at = ?").run(now - 60000); // waiting 1 minute
kv.set("run:kind", "main"); kv.set("run:started", String(now - 30000));
await call("tools/call", { name: "runlog_write", arguments: { run: "main", text: "Did things." } });
now += 6 * 60000; await flush(); // past the urgent gap, still mid-slot
assert.equal(fires, 2, "chain does not start a run mid-slot, even with an urgent item waiting");
now = Math.floor(now / slot) * slot + slot + 10000; await flush();
assert.ok(fires >= 3, "leftover work runs at the next slot");

// CATCH-UP: work that has already waited a whole slot starts the next run at once (busy hour, 2026-12-03).
done(); now = Math.floor(now / slot) * slot + 4 * 60000; lastWake(now - 3 * 60000);
sq.prepare("UPDATE items SET status = 'new', created_at = ?").run(now - 20 * 60000);
kv.set("run:kind", "main"); kv.set("run:started", String(now - 30000));
let f0 = fires;
await call("tools/call", { name: "runlog_write", arguments: { run: "main", text: "Kept short." } });
await new Promise((r) => setTimeout(r, 50));
assert.equal(fires, f0 + 1, "a backlog older than a slot starts the next run at once");
assert.match(JSON.parse(kv.get("wake:log"))[0].reason, /catch-up/);
// ...unless WAKE_FIXED_CATCHUP_MINUTES=0.
done(); now += 2 * 60000;
kv.set("run:kind", "main"); kv.set("run:started", String(now - 30000));
f0 = fires;
await W.fetch(new Request("https://x/mcp/s3cret", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "runlog_write", arguments: { run: "main", text: "Kept short." } } }) }), { ...env, WAKE_FIXED_CATCHUP_MINUTES: "0" }, {});
await new Promise((r) => setTimeout(r, 50));
assert.equal(fires, f0, "catch-up off waits for the slot");


// A failed fire retries after WAKE_FIXED_URGENT_MINUTES, not the next minute (a failed fire can still start a run).
done(); now = Math.floor(now / slot) * slot + slot + 5000;
let fail = true; const realFetch = globalThis.fetch;
globalThis.fetch = async (u) => { if (String(u).startsWith("https://fire")) { fires++; return new Response("busy", { status: fail ? 500 : 200 }); } throw new Error("net " + u); };
await post(9, "MVA ROUTE 52"); await flush();
const before = fires; fail = false;
now += 60000; await flush(); now += 60000; await flush();
assert.equal(fires, before, "no retry 1-2 minutes after a failed fire");
now += 4 * 60000; await flush();
assert.equal(fires, before + 1, "retries after the urgent gap");
const log = JSON.parse(kv.get("wake:log"));
assert.ok(log.length >= 2 && log.some((w) => !w.ok), "wake log records reasons and failures");
globalThis.fetch = realFetch;
console.log("fixedruns ok");
