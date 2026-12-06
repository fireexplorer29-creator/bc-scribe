import { DatabaseSync } from "node:sqlite";
const W = (await import("./generated/worker.mjs")).default;
const sq = new DatabaseSync(":memory:");
// Minimal D1 shim
function stmt(sql, args = []) {
  return {
    bind: (...a) => stmt(sql, a),
    _sql: sql, _args: args,
    async first() { const s = sq.prepare(sql); const r = /RETURNING|^\s*SELECT/i.test(sql) ? s.get(...args) : (s.run(...args), null); return r ?? null; },
    async all() { const s = sq.prepare(sql); return { results: s.all(...args) }; },
    async run() { sq.prepare(sql).run(...args); return { success: true }; },
  };
}
const DB = { prepare: (sql) => stmt(sql), async batch(list) { const out = []; for (const s of list) { if (/RETURNING|^\s*SELECT/i.test(s._sql)) out.push({ results: sq.prepare(s._sql).all(...s._args) }); else { sq.prepare(s._sql).run(...s._args); out.push({ success: true }); } } return out; } };
const kv = new Map();
const SEEN = { async list({prefix=""}={}) { return { keys: [...kv.keys()].filter(k=>k.startsWith(prefix)).map(name=>({name})), list_complete: true }; }, async get(k) { return kv.get(k) ?? null; }, async put(k, v) { kv.set(k, String(v)); }, async delete(k) { kv.delete(k); } };
const env = { DB, SEEN, MCP_SECRET: "s3cret", TLR_SECRET: "t", STREETS: "off", TIMEZONE: "America/Chicago", AUTO_POST: "off", COVERAGE_COUNTIES: "Brazoria County, TX", AUTO_POST_COUNTIES: "Brazoria County, TX", CATEGORY_VEHICLE_FIRE: "auto", POLL_TALKGROUPS: "1/789", REVIEW_TOKEN: "test-only" };
globalThis.fetch = async (u) => { throw new Error("no network in test: " + u); };
const call = async (method, params, id = 1) => {
  const res = await W.fetch(new Request("https://x/mcp/s3cret", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) }), env, {});
  return res.status === 202 ? null : await res.json();
};
const tool = async (name, args) => { const r = await call("tools/call", { name, arguments: args }); const t = r.result.content[0].text; return r.result.isError ? t : JSON.parse(t); };

import assert from "node:assert/strict";
const res = await W.fetch(new Request("https://x/", {method:"POST",headers:{"X-Webhook-Secret":"t"},body:JSON.stringify({message:"TXWARN- Brazoria County / Alvin FD Primary",timestamp:Date.parse("2026-12-06T10:30:00-06:00"),transcription:"Alvin Fire Department, respond to a reported vehicle fire on Highway 6 near Highway 35. Caller reports smoke and flames coming from the engine compartment.",metadata:{callId:111,talkgroupLabel:"Alvin FD Primary",systemLabel:"TXWARN- Brazoria County",systemRef:1,talkgroupRef:789}})}),env,{waitUntil(){}});
const receipt=await res.json();
assert.equal(res.status,200);
assert.equal(receipt.ok,true);
assert.ok(receipt.saved);
console.log("TEST webhook HTTP",res.status);
const work=await tool("get_work",{});
assert.equal(work.new_alerts.length,1);
assert.match(work.new_alerts[0].text,/vehicle fire/i);
console.log("TEST queued alert:",work.new_alerts[0].text);
const id=work.new_alerts[0].id;
assert.deepEqual((await tool("claim",{ids:[id],run:"main"})).claimed,[id]);
// Fixed sample response stands in for the model. No AI or production network calls.
const text = "🔥 Vehicle Fire · Highway 6 near Highway 35 · Alvin, Brazoria County, TX · Dec 6, 2026, 10:30 AM\n\nAlvin Fire Department is responding to a reported vehicle fire. Smoke and flames were reported coming from the vehicle's engine compartment.\n\nInformation is from live scanner transcriptions and may not be complete or accurate.\n🎧 Listen to live scanner traffic and receive alerts ➜ https://radio.bc-scanner.org";
const p=await tool("post_create",{text,category:"vehicle_fire",auto_post_minutes:5});
assert.equal(p.state,"draft",JSON.stringify(p));
assert.equal(p.auto_post_at,null);
const row=sq.prepare("SELECT state,text,auto_post_at,fb_id FROM posts WHERE id=?").get(p.id);
assert.equal(row.state,"draft");
assert.equal(row.fb_id,null);
assert.equal(row.auto_post_at,null);
console.log("TEST draft persisted:",JSON.stringify(p));
console.log("TEST sample post:\n"+row.text);
assert.equal((await tool("mark",{items:[{id,outcome:"SIMULATION: private draft"}]})).marked,1);
assert.equal((await tool("get_work",{})).new_alerts.length,0);
console.log("TEST PASS: isolated webhook, queue, claim, private draft, mark; no real publishing or AI");
