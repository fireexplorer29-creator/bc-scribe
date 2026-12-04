// Webhook talkgroup filter: TALKGROUPS, or else POLL_TALKGROUPS, with whole-system "sys/*" entries.
import fs from "fs";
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
globalThis.fetch = async () => new Response("no", { status: 500 });
const base = { DB, SEEN, MCP_SECRET: "s", TLR_SECRET: "t", NOTIFY: "off", WEATHER: "off", TALKGROUP_CHECK: "off" };
let n = 1000;
async function hook(env, systemRef, talkgroupRef, label) {
  const r = await W.fetch(new Request("https://x/", { method: "POST", headers: { "X-Webhook-Secret": "t", "Content-Type": "application/json" },
    body: JSON.stringify({ message: "Test / " + label, transcription: "STRUCTURE FIRE 100 ELM STREET", timestamp: Date.now(), metadata: { callId: n++, systemRef, talkgroupRef, talkgroupLabel: label } }) }), env, { waitUntil() {} });
  return await r.json();
}
// POLL_TALKGROUPS alone narrows the webhook too
const env1 = { ...base, POLL_TALKGROUPS: "21019/*, 2121/21142" };
assert.ok(!(await hook(env1, 21019, 1939, "BCFIREPG")).skipped, "whole system kept");
assert.ok(!(await hook(env1, 2121, 21142, "KSP14B")).skipped, "pair kept");
assert.match((await hook(env1, 54025, 5309, "Grnbrier Co Page")).skipped || "", /not in POLL_TALKGROUPS/);
assert.match((await hook(env1, 2121, 21092, "KSP09B")).skipped || "", /not in POLL_TALKGROUPS/);
// TALKGROUPS wins when set, and still matches by label or ref
const env2 = { ...base, POLL_TALKGROUPS: "21019/*", TALKGROUPS: "grnbrier co page" };
assert.ok(!(await hook(env2, 54025, 5309, "Grnbrier Co Page")).skipped);
assert.match((await hook(env2, 21019, 1939, "BCFIREPG")).skipped || "", /not in TALKGROUPS/);
// Neither set: everything kept
assert.ok(!(await hook({ ...base }, 54025, 5309, "Grnbrier Co Page")).skipped);
console.log("tgfilter ok");
