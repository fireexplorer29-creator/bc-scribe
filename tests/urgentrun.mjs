// URGENT RUN, FIRE AND RESCUE DELAY and BACKUP AI ACCOUNT.
// - An urgent alert during a run (that has read its work) starts a second run at once; that run's get_work
//   returns run_as "urgent" and only urgent alerts; its run log ends only the urgent run.
// - URGENT_AUTO_POST_DELAY_MINUTES shortens the delay for structure fires, not for other calls.
// - A refused wake goes to the backup account; a run that never reaches get_work switches accounts.
// - MCP_SECRET_BACKUP opens the connector too.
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
const env = { DB, SEEN, TLR_SECRET: "t", MCP_SECRET: "s3cret", MCP_SECRET_BACKUP: "b4ckup", CLAUDE_FIRE_URL: "https://fire/main", CLAUDE_FIRE_TOKEN: "k",
  STREETS: "off", NOTIFY: "off", WEATHER: "off", CLEANUP: "off", POLL: "off", AUTO_POST: "on", AUTO_POST_DELAY_MINUTES: "10", URGENT_AUTO_POST_DELAY_MINUTES: "3" };
const fired = [];
let mainStatus = 200;
globalThis.fetch = async (u, o) => {
  u = String(u);
  if (u.startsWith("https://fire/")) { fired.push({ u, text: JSON.parse(o.body).text }); return new Response("{}", { status: u.endsWith("/main") ? mainStatus : 200 }); }
  throw new Error("net " + u);
};
let now = Date.now();
Date.now = () => now;
const call = async (method, params, secret = "s3cret") => {
  const res = await W.fetch(new Request("https://x/mcp/" + secret, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }), env, {});
  return res.status === 202 ? null : res.status === 404 ? 404 : await res.json();
};
const tool = async (name, args) => { const r = await call("tools/call", { name, arguments: args }); const t = r.result.content[0].text; return r.result.isError ? t : JSON.parse(t); };
const hook = async (id, text) => { const p = []; await W.fetch(new Request("https://x/", { method: "POST", headers: { "X-Webhook-Secret": "t", "content-type": "application/json" },
  body: JSON.stringify({ message: "Boyd / Fire", transcription: text, timestamp: now, metadata: { callId: id, talkgroupLabel: "Fire" } }) }), env, { waitUntil: (x) => p.push(x) }); await Promise.all(p); };
const cron = async () => { const p = []; await W.scheduled({}, env, { waitUntil: (x) => p.push(x) }); await Promise.all(p); await new Promise((r) => setTimeout(r, 30)); };

await call("initialize", { protocolVersion: "2025-06-18" });
assert.equal(await call("initialize", { protocolVersion: "2025-06-18" }, "wrong"), 404, "wrong secret refused");
assert.ok((await call("initialize", { protocolVersion: "2025-06-18" }, "b4ckup")).result, "MCP_SECRET_BACKUP opens the connector");
await tool("get_work", {});

// 1. A routine alert wakes the main run, which reads its work.
await hook(1, "MED 4 RESPOND TO 1200 MAIN STREET FOR A FALL");
assert.equal(fired.length, 1, "first alert wakes the main task");
now += 60000;
const w1 = await tool("get_work", {});
assert.ok(!w1.run_as, "a normal run has no run_as");
await tool("claim", { ids: w1.new_alerts.map((a) => a.id), run: "main" });

// 2. A structure fire page while that run is going starts the urgent run at once.
now += 60000;
await hook(2, "ENGINE 1 RESPOND TO 1200 MAIN STREET FOR A STRUCTURE FIRE");
await hook(3, "MED 5 RESPOND TO 1300 MAIN STREET FOR CHEST PAIN");
assert.equal(fired.length, 2, "urgent alert during a run starts the urgent run");
assert.match(fired[1].text, /URGENT RUN/);
now += 60000;
const wu = await tool("get_work", {});
assert.equal(wu.run_as, "urgent", "the next get_work is the urgent run's");
assert.deepEqual(wu.new_alerts.map((a) => /STRUCTURE FIRE/.test(a.text)), [true], "only the urgent alert");
assert.equal(wu.new_context.length, 0);
const c = await tool("claim", { ids: wu.new_alerts.map((a) => a.id), run: "urgent" });
assert.equal(c.claimed.length, 1);
// A second urgent alert while the urgent run is going does not start another.
await hook(4, "ENGINE 2 RESPOND TO 900 OAK STREET FOR A HOUSE FIRE");
assert.equal(fired.length, 2, "one urgent run at a time");
// Post: a structure fire gets the fire-and-rescue delay; another call keeps the normal one.
const fireInc = await tool("incident_save", { title: "fire", track: "x" });
const pf = await tool("post_create", { text: "🔥 Possible Structure Fire · 1200 block of Main Street · Ashland, Boyd County, KY · Dec 8, 2026, 4:31 PM\n\nAshland FD responded.", auto_post_minutes: 10, incident_id: fireInc.id, image: { e: "🔥", l1: "FIRE", l2: "x", l3: "Ashland, Boyd Co, KY", mode: "pin", lat: "38.4", lon: "-82.6" } });
const crashInc = await tool("incident_save", { title: "crash", track: "x" });
const pc = await tool("post_create", { text: "🚗 Vehicle Crash · 1200 block of Main Street · Ashland, Boyd County, KY · Dec 8, 2026, 4:31 PM\n\nAshland FD responded.", auto_post_minutes: 2, incident_id: crashInc.id, image: { e: "🚗", l1: "CRASH", l2: "x", l3: "Ashland, Boyd Co, KY", mode: "pin", lat: "38.4", lon: "-82.6" } });
const at = (id) => sq.prepare("SELECT auto_post_at FROM posts WHERE id = ?").get(id).auto_post_at;
assert.equal(Math.round((at(pf.id) - now) / 60000), 3, "structure fire uses URGENT_AUTO_POST_DELAY_MINUTES");
assert.equal(Math.round((at(pc.id) - now) / 60000), 10, "a crash keeps the minimum delay");
await tool("mark", { items: [{ id: wu.new_alerts[0].id, outcome: "new post" }], run: "urgent" });
// The urgent run's log ends only the urgent run, and starts the next urgent run for the house fire.
await tool("runlog_write", { run: "urgent", text: "Urgent: fire posted." });
assert.equal(sq.prepare("SELECT run FROM runlogs ORDER BY id DESC").get().run, "urgent");
assert.ok(Number(kv.get("run:done") || 0) < Number(kv.get("run:started")), "main run still in progress");
assert.equal(fired.length, 3, "waiting house fire starts the next urgent run");
now += 60000;
const wu2 = await tool("get_work", {});
assert.equal(wu2.run_as, "urgent");
assert.equal(wu2.new_alerts.length, 1);
await tool("mark", { items: [{ id: wu2.new_alerts[0].id, outcome: "x" }], run: "urgent" });
await tool("runlog_write", { run: "urgent", text: "done" });
await tool("mark", { items: w1.new_alerts.map((a) => ({ id: a.id, outcome: "skipped" })), run: "main" });
await tool("runlog_write", { run: "main", text: "main done" });
assert.ok(Number(kv.get("run:done")) >= Number(kv.get("run:started")), "main run log ends the main run");
console.log("urgent run ok");

// 3. URGENT_RUN=off: no second run.
{
  env.URGENT_RUN = "off";
  kv.set("run:started", String(now)); kv.set("run:picked", String(now + 1)); kv.delete("run:done");
  const n = fired.length;
  await hook(10, "ENGINE 1 RESPOND FOR A STRUCTURE FIRE AT 500 ELM STREET");
  assert.equal(fired.length, n, "URGENT_RUN=off waits for the run");
  delete env.URGENT_RUN;
  kv.set("run:done", String(now + 2));
  sq.exec("UPDATE items SET status = 'done'"); kv.delete("wake:pending");
}

// 4. BACKUP: the main trigger refuses, the backup is woken and stays in use.
env.CLAUDE_FIRE_URL_BACKUP = "https://fire/backup"; env.CLAUDE_FIRE_TOKEN_BACKUP = "kb";
now += 10 * 60000;
mainStatus = 429;
let n = fired.length;
await hook(20, "MED 4 RESPOND TO 1200 MAIN STREET FOR A FALL");
assert.deepEqual(fired.slice(n).map((f) => f.u), ["https://fire/main", "https://fire/backup"], "refused main wake goes to the backup");
assert.equal(kv.get("run:target"), "backup");
assert.ok(Number(kv.get("ai:backup_until")) > now, "backup in use for the hold time");
await tool("get_work", {}); await tool("runlog_write", { run: "main", text: "ok" });
now += 10 * 60000; mainStatus = 200; n = fired.length;
await hook(21, "MED 4 RESPOND TO 1300 MAIN STREET FOR A FALL");
assert.deepEqual(fired.slice(n).map((f) => f.u), ["https://fire/backup"], "next wake goes straight to the backup");
await tool("get_work", {}); await tool("runlog_write", { run: "main", text: "ok" });
// AI_ACCOUNT=primary overrides.
env.AI_ACCOUNT = "primary"; now += 10 * 60000; n = fired.length;
await hook(22, "MED 4 RESPOND TO 1400 MAIN STREET FOR A FALL");
assert.deepEqual(fired.slice(n).map((f) => f.u), ["https://fire/main"], "AI_ACCOUNT=primary");
await tool("get_work", {}); await tool("runlog_write", { run: "main", text: "ok" });
delete env.AI_ACCOUNT;
console.log("backup failover ok");

// 5. A run that never reaches get_work: after RUN_START_MINUTES the cron switches accounts and wakes again.
kv.delete("ai:backup_until");
now += 10 * 60000; n = fired.length;
await hook(30, "MED 4 RESPOND TO 1500 MAIN STREET FOR A FALL");
assert.deepEqual(fired.slice(n).map((f) => f.u), ["https://fire/main"]);
now += 3 * 60000; await cron();
assert.equal(fired.length, n + 1, "not yet: the run may still be starting");
now += 4 * 60000; await cron();
assert.equal(kv.get("run:target"), "backup", "a run that didn't start switches to the backup");
assert.deepEqual(fired.slice(n + 1).map((f) => f.u), ["https://fire/backup"], "and wakes it at once");
// A run that did start (called get_work) is never counted as missed.
await tool("get_work", {});
now += 8 * 60000; const m = fired.length; await cron();
assert.equal(fired.length, m, "a started run is not a miss");
console.log("run start check ok");
