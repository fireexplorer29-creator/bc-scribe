// The talkgroups connector tool: ThinLine's /systems and /talkgroups, faked here.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
const W = (await import("./generated/worker.mjs")).default;
const sq = new DatabaseSync(":memory:");
function stmt(sql, args = []) { return { bind: (...a) => stmt(sql, a), _sql: sql, _args: args,
  async first() { const s = sq.prepare(sql); return (/RETURNING|^\s*SELECT/i.test(sql) ? s.get(...args) : (s.run(...args), null)) ?? null; },
  async all() { return { results: sq.prepare(sql).all(...args) }; }, async run() { sq.prepare(sql).run(...args); return {}; } }; }
const DB = { prepare: (sql) => stmt(sql), async batch(list) { for (const s of list) sq.prepare(s._sql).run(...s._args); return []; } };
const kv = new Map();
const SEEN = { async get(k) { return kv.get(k) ?? null; }, async put(k, v) { kv.set(k, String(v)); }, async delete(k) { kv.delete(k); }, async list() { return { keys: [] }; } };
let old = false, extra = null, discord = [];
globalThis.fetch = async (u, init = {}) => {
  u = String(u);
  if (u.startsWith("https://discord.example")) { discord.push(JSON.parse(init.body)); return new Response(null, { status: 204 }); }
  if (old) return new Response("not found", { status: 404 });
  if (u.includes("/api/public/v1/systems")) return new Response(JSON.stringify({ systems: [{ systemRef: 39053, label: "Gallia OH Public Safety", talkgroupCount: 2 }, { systemRef: 21019, label: "Boyd KY Public Safety", talkgroupCount: 1 }] }));
  if (u.includes("/api/public/v1/talkgroups")) {
    const ref = new URL(u).searchParams.get("systemRef");
    const all = [
      { systemRef: 39053, talkgroupRef: 101, label: "GALFIREPG", name: "Gallia Fire Paging", tag: "Fire Dispatch", groups: ["Fire"], systemLabel: "Gallia OH Public Safety" },
      { systemRef: 39053, talkgroupRef: 102, label: "GALSO", name: "Gallia Sheriff", tag: "Law Dispatch", groups: ["Law"], systemLabel: "Gallia OH Public Safety" },
      { systemRef: 21019, talkgroupRef: 1939, label: "BCFIREPG", name: "Boyd Fire Paging", tag: "Fire Dispatch", groups: [], systemLabel: "Boyd KY Public Safety" },
    ];
    if (extra) all.push(extra);
    return new Response(JSON.stringify({ talkgroups: ref ? all.filter((t) => String(t.systemRef) === ref) : all }));
  }
  return new Response("{}");
};
const env = { TLR_HOST: "https://tlr.example", TLR_API_KEY: "tlr_SECRETKEY", SEEN, DB, REVIEW_TOKEN: "rt_SECRETTOKEN", MCP_SECRET: "mcp_SECRET", DISCORD_WEBHOOK_URL: "https://discord.example/hook" };
const mcp = async (name, args) => { const r = await W.fetch(new Request("https://x/mcp", { method: "POST", headers: { Authorization: "Bearer mcp_SECRET" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), env, {}); const j = await r.json(); const t = j.result.content[0].text; return j.result.isError ? "ERR " + t : JSON.parse(t); };
const tl = await (await W.fetch(new Request("https://x/mcp", { method: "POST", headers: { Authorization: "Bearer mcp_SECRET" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }), env, {})).json();
assert.ok(tl.result.tools.some((t) => t.name === "talkgroups"));
const sys = await mcp("talkgroups", {});
assert.equal(sys.systems[0].label, "Boyd KY Public Safety");
assert.equal(sys.systems[1].system_ref, 39053);
const g = await mcp("talkgroups", { system_ref: [39053] });
assert.equal(g.count, 2);
assert.equal(g.talkgroups[0], "Gallia OH Public Safety [39053/101] GALFIREPG | Gallia Fire Paging | Fire Dispatch | Fire");
const s = await mcp("talkgroups", { search: "fire paging" });
assert.equal(s.count, 2);
const none = await mcp("talkgroups", { system_ref: [39079] });
assert.equal(none.count, 0); assert.ok(none.hint);
// Daily talkgroup check: the first run saves the list, a later run reports what changed.
const ctx = { waitUntil: (p) => p, pending: [] };
const sched = async () => { let p; await W.scheduled({}, env, { waitUntil: (x) => { p = x; } }); await p; };
await sched();
assert.equal(JSON.parse(kv.get("tg:status")).baseline, true);
assert.equal(discord.length, 0);
await sched(); // within 24 h: no new check
extra = { systemRef: 39079, talkgroupRef: 7, label: "JACKFIRE", name: "Jackson Fire", tag: "", groups: [], systemLabel: "Jackson OH Public Safety" };
kv.set("tg:at", "0");
await sched();
const st = JSON.parse(kv.get("tg:status"));
assert.equal(st.changed, 1);
assert.equal(discord.length, 1);
assert.match(discord[0].embeds[0].description, /➕ Jackson OH Public Safety \[39079\/7\] JACKFIRE \(Jackson Fire\)/);
const sys2 = await mcp("talkgroups", {});
assert.equal(sys2.talkgroup_check.recent_changes.length, 1);
// Setup page and its check button
const page = await W.fetch(new Request("https://x/review/setup", { headers: { Cookie: "scribe_review=rt_SECRETTOKEN" } }), env, {});
assert.equal(page.status, 200);
const html = await page.text();
assert.match(html, /Systems this key can hear \(2\)/);
assert.match(html, /JACKFIRE/);
assert.ok(!/SECRETKEY|SECRETTOKEN|mcp_SECRET/.test(html));
const btn = await W.fetch(new Request("https://x/review/api/talkgroups-check", { method: "POST", headers: { Cookie: "scribe_review=rt_SECRETTOKEN", "X-Scribe": "1", "Content-Type": "application/json" }, body: "{}" }), env, {});
assert.equal((await btn.json()).changed, 0);
const noauth = await W.fetch(new Request("https://x/review/setup"), env, {});
assert.equal(noauth.status, 403);
// Fixed winter and summer timestamps must respect the configured zone and upstream default.
for (const [iso, central, eastern] of [
  ["2026-12-03T02:43:00Z", "8:43 PM", "9:43 PM"],
  ["2026-07-03T02:43:00Z", "9:43 PM", "10:43 PM"],
]) {
  kv.set("tg:status", JSON.stringify({ ...st, at: Date.parse(iso) }));
  for (const [zone, expected] of [["America/Chicago", central], ["America/New_York", eastern], [undefined, eastern]]) {
    env.TIMEZONE = zone;
    const data = await mcp("talkgroups", {});
    assert.equal(data.talkgroup_check.status.at, expected);
    const response = await W.fetch(new Request("https://x/review/setup", { headers: { Cookie: "scribe_review=rt_SECRETTOKEN" } }), env, {});
    assert.ok((await response.text()).includes(expected + ":"));
  }
}
delete env.TIMEZONE;
old = true;
assert.match(await mcp("talkgroups", {}), /^ERR .*26\.12\.01/);
console.log("talkgroups ok");
