// RADIO IDs: the Worker learns dispatch consoles and units from 🆔 radio IDs, labels radio-batch and alert lines,
// keeps learned unit labels in shadow mode, honours the owner's choices and the network map.
import fs from "fs";
import assert from "assert";
import { DatabaseSync } from "node:sqlite";
fs.writeFileSync("radios_w.mjs", fs.readFileSync("worker.mjs", "utf8") + "\nexport { unitsText, radioEdgeNumbers, radioNetworkOf };");
const mod = await import("./radios_w.mjs");
const W = mod.default;
const { unitsText, radioEdgeNumbers, radioNetworkOf } = mod;

// Pure helpers
assert.equal(unitsText([{ unitRef: 6, label: "Dispatch", learned: true }, { unitRef: 894, label: "BRAVO 71" }, 1605]), "6 (~Dispatch), 894 (BRAVO 71), 1605");
assert.deepEqual(radioEdgeNumbers("816 BASE WERE GOING TO BE CLEAR"), ["816"]);
assert.deepEqual(radioEdgeNumbers("COPY MEDIC 5 SHOW YOU ON SCENE"), ["MEDIC 5"]);
assert.deepEqual(radioEdgeNumbers("10 4 THANK YOU"), []);
assert.deepEqual(radioEdgeNumbers("104 IM CLEAR"), []);
assert.equal(radioNetworkOf({ "5454": "WVSIRN", "54011/4109": "WVSIRN" }, 54011, 4109), "WVSIRN");
assert.equal(radioNetworkOf({ "5454": "WVSIRN", "54011/4109": "WVSIRN" }, 54011, 1131), "sys:54011");
assert.equal(radioNetworkOf({ "5454": "WVSIRN" }, 5454, 9015), "WVSIRN");

// Worker run against in-memory D1 and KV
const sq = new DatabaseSync(":memory:");
function stmt(sql, args = []) { return { bind: (...a) => stmt(sql, a), _sql: sql, _args: args,
  async first() { const s = sq.prepare(sql); return (/RETURNING|^\s*SELECT/i.test(sql) ? s.get(...args) : (s.run(...args), null)) ?? null; },
  async all() { return { results: sq.prepare(sql).all(...args) }; }, async run() { sq.prepare(sql).run(...args); return {}; } }; }
const DB = { prepare: (sql) => stmt(sql), async batch(list) { for (const s of list) sq.prepare(s._sql).run(...s._args); return []; } };
const kv = new Map();
const SEEN = { async get(k) { return kv.get(k) ?? null; }, async put(k, v) { kv.set(k, String(v)); }, async delete(k) { kv.delete(k); }, async list() { return { keys: [] }; } };
let calls = [];
globalThis.fetch = async (u) => {
  u = String(u);
  if (u.includes("/api/public/v1/transcripts")) return new Response(JSON.stringify({ results: calls }), { status: 200 });
  return new Response("no", { status: 500 });
};
const env = { DB, SEEN, MCP_SECRET: "s", TLR_SECRET: "t", TLR_HOST: "https://tlr", TLR_API_KEY: "k", REVIEW_TOKEN: "rt",
  POLL: "on", CONTEXT: "always", POLL_KEYWORDS: "structure fire", CONTEXT_EVERY_MINUTES: "1", RADIO_EVERY_MINUTES: "1",
  NOTIFY: "off", WEATHER: "off", TALKGROUP_CHECK: "off" };
const run = async () => { await new Promise((res) => { const p = []; W.scheduled({}, env, { waitUntil: (x) => p.push(x) }); Promise.all(p).then(res); }); };
const rv = async (path, body) => { const r = await W.fetch(new Request("https://x/review/api/" + path, { method: body ? "POST" : "GET", headers: { Cookie: "scribe_review=rt", "X-Scribe": "1", "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }), env, {}); return [r.status, await r.json()]; };

const now = Date.now();
const DISPATCH_LINES = [
  "STATION 6 RESPOND TO 200 MAIN STREET FOR A 60 YEAR OLD MALE CHEST PAIN",
  "114 THE CALLER ADVISED THE VEHICLE IS IN THE DITCH",
  "140 COPY YOU CAN DISREGARD THE LAST",
  "21 BE ADVISED THE COMPLAINANT STATES HE LEFT ON FOOT",
  "COPY 33 SHOW YOU ON SCENE AT 1942 HOURS",
  "52 RESPOND TO THE HIGH SCHOOL FOR A FALL",
];
const UNIT_LINES = ["114 WERE EN ROUTE TO THE HOSPITAL NOW", "114 ON SCENE WITH THE PATIENT", "MEDIC 114 IS BACK IN SERVICE AND AVAILABLE", "114 SHOW US TRANSPORTING ONE"];
let id = 1;
const mk = (ts, unit, text, tg = 1131, label = "EMS DISP") => ({ callId: id++, timestamp: ts, systemRef: 54011, talkgroupRef: tg, systemLabel: "Test County", talkgroupLabel: label, transcript: text, units: [unit] });
// 24 dispatcher lines from radio 6, 12 lines from unit radio 114, 4 from a radio heard once in a while.
for (let i = 0; i < 24; i++) calls.push(mk(now - 15 * 60000 + i * 11000, 6, DISPATCH_LINES[i % DISPATCH_LINES.length]));
for (let i = 0; i < 12; i++) calls.push(mk(now - 14 * 60000 + i * 11000, 114, UNIT_LINES[i % UNIT_LINES.length]));
for (let i = 0; i < 4; i++) calls.push(mk(now - 13 * 60000 + i * 11000, 777, "GOOD COPY THANKS FOR THE HELP TODAY"));
// A call on the same system but another talkgroup and a call with no radio ID
calls.push(mk(now - 12 * 60000, 6, "PATCHED TRAFFIC FROM THE OTHER CHANNEL GOES HERE NOW", 2222, "LAW 2"));
calls.push({ ...mk(now - 12 * 60000, 0, "ANALOG CHANNEL WITH NO RADIO ID AT ALL HERE"), units: [] });
await run();

const row = (k) => sq.prepare("SELECT * FROM radio_ids WHERE k = ?").get(k);
const disp = row("sys:54011|6"), unit = row("sys:54011|114"), other = row("sys:54011|777");
assert.ok(disp, "dispatch radio saved");
assert.equal(disp.learned_role, "dispatch", JSON.stringify(disp));
assert.deepEqual(JSON.parse(disp.learned_tgs), ["54011/1131"], "dispatch only on the talkgroup where it was learned");
assert.equal(unit.learned_role, "unit", JSON.stringify(unit));
assert.equal(unit.learned_label, "Medic 114");
assert.equal(other.learned_role, null);
assert.equal(sq.prepare("SELECT count(*) AS n FROM radio_ids").get().n, 3);

// The same transmission arriving through two systems mapped to one network counts once
assert.equal((await rv("radios/network", { rule: "8888", network: "Big Net" }))[0], 200);
assert.equal((await rv("radios/network", { rule: "8889", network: "Big Net" }))[0], 200);
const c0 = Number(kv.get("radio:cursor"));
calls.push({ ...mk(c0 + 1, 4242, "4242 EN ROUTE TO THE CALL"), systemRef: 8888, talkgroupRef: 1 });
calls.push({ ...mk(c0 + 2, 4242, "4242 EN ROUTE TO THE CALL"), systemRef: 8889, talkgroupRef: 7 });
await run();
assert.equal(row("Big Net|4242").n, 1, "duplicate copy counted once");
await rv("radios/network", { rule: "8888", remove: true }); await rv("radios/network", { rule: "8889", remove: true });

// Second pass: nothing new to count (cursor), counts unchanged
const n1 = disp.n;
await run();
assert.equal(row("sys:54011|6").n, n1, "the same calls are not counted twice");

// New traffic: the radio batch shows ~Dispatch on its talkgroup, nothing on the patched talkgroup, and the
// learned unit label stays out (shadow mode).
const batchLines = () => sq.prepare("SELECT body FROM items WHERE kind = 'context' ORDER BY id DESC LIMIT 1").get().body;
calls.push(mk(now - 2 * 60000, 6, "114 YOU CAN RESPOND TO 300 OAK STREET FOR A FALL"));
calls.push(mk(now - 2 * 60000 + 500, 114, "114 COPY WERE EN ROUTE FROM THE STATION"));
calls.push(mk(now - 2 * 60000 + 900, 6, "PATCHED TRAFFIC ON THE LAW CHANNEL CAR 9 TO HEADQUARTERS", 2222, "LAW 2"));
await run();
let b = batchLines();
assert.ok(b.includes("🆔 6 (~Dispatch)\n📻 \"114 YOU CAN RESPOND"), b);
assert.ok(/LAW 2 \[54011\/2222\][^\n]*🆔 6\n/.test(b), "no dispatch label on the patched talkgroup:\n" + b);
assert.ok(/🆔 114\n/.test(b), "unit label stays in shadow mode:\n" + b);

// RADIO_UNIT_LABELS=on: learned unit labels go to the bot too
env.RADIO_UNIT_LABELS = "on";
calls.push(mk(now - 1.5 * 60000, 114, "114 ON SCENE AT OAK STREET WITH ONE PATIENT"));
await run();
assert.ok(batchLines().includes("🆔 114 (~Medic 114)"), batchLines());
delete env.RADIO_UNIT_LABELS;

// Dropdown data for the network map: ThinLine's talkgroup list plus talkgroups the learner heard
kv.set("tg:snap", JSON.stringify({ "54011/1131": ["Test County", "EMS DISP", ""], "5454/9015": ["State Police", "Troop 5", ""] }));
{ const [cs, cj] = await rv("radios/channels");
  assert.equal(cs, 200);
  assert.ok(cj.systems.some((x) => x.ref === "5454" && x.label === "State Police") && cj.systems.some((x) => x.ref === "54011"), JSON.stringify(cj.systems));
  assert.ok(cj.talkgroups.some((g) => g.key === "54011/2222" && g.label === "LAW 2"), "heard talkgroup listed: " + JSON.stringify(cj.talkgroups)); }

// Transcripts for one radio, from saved batches and alerts only, matched by exact ID and network
{ const [ls, lj] = await rv("radios/lines?k=" + encodeURIComponent("sys:54011|114"));
  assert.equal(ls, 200);
  assert.ok(lj.lines.length > 0 && lj.lines.every((l) => /114/.test(l.text) || l.text.length), JSON.stringify(lj).slice(0, 300));
  assert.ok(lj.lines.some((l) => l.text.startsWith("114 COPY WERE EN ROUTE")), JSON.stringify(lj.lines.slice(0, 3)));
  const [, l6] = await rv("radios/lines?k=" + encodeURIComponent("sys:54011|6"));
  assert.ok(l6.lines.length && l6.lines.every((l) => !/^114 (ON SCENE|WERE EN ROUTE|COPY WERE)/.test(l.text)), "radio 6 lines only"); }

// Owner choices on the Radios tab
let [st, list] = await rv("radios");
assert.equal(st, 200);
assert.ok(list.radios.length === 4 && list.radios[0].k === "sys:54011|6", JSON.stringify(list.radios.map((r) => r.k)));
assert.equal((await rv("radios/set", { k: "sys:54011|114", action: "rename", label: "Squad 14" }))[0], 200);
assert.equal((await rv("radios/set", { k: "sys:54011|6", action: "ignore" }))[0], 200);
assert.equal((await rv("radios/set", { k: "sys:54011|777", action: "confirm" }))[0], 400, "nothing learned to confirm");
calls.push(mk(now - 1 * 60000, 6, "114 THE CALLER ADVISED THEY ARE AT THE BACK DOOR"));
calls.push(mk(now - 1 * 60000 + 500, 114, "114 COPY ARRIVING AT THE BACK DOOR NOW"));
await run();
b = batchLines();
assert.ok(/🆔 6\n📻 "114 THE CALLER/.test(b), "ignored radio has no label:\n" + b);
assert.ok(b.includes("🆔 114 (Squad 14)"), "owner label, no ~:\n" + b);
// Owner labels survive relearning
assert.equal(row("sys:54011|114").owner_label, "Squad 14");
assert.equal((await rv("radios/set", { k: "sys:54011|6", action: "reset" }))[0], 200);
assert.equal(row("sys:54011|6").owner_state, null);
// A person's name can't sneak in through punctuation, and "dispatch" sets the role
await rv("radios/set", { k: "sys:54011|777", action: "rename", label: "dispatch" });
assert.equal(row("sys:54011|777").owner_role, "dispatch");
assert.equal(row("sys:54011|777").owner_label, "Dispatch");

// CSV export: owner labels by default, learned ones with ?learned=1, one row per ThinLine system
{ const ex = async (q) => (await W.fetch(new Request("https://x/review/api/radios/export" + q, { headers: { Cookie: "scribe_review=rt", "X-Scribe": "1" } }), env, {})).text();
  const own = await ex("");
  assert.ok(own.startsWith("system_ref,unit_ref,label,role,source,network\n"), own);
  assert.ok(own.includes("54011,114,Squad 14,unit,owner,sys:54011"), own);
  assert.ok(!own.includes(",learned,"), own);
  const all = await ex("?learned=1");
  assert.ok(all.includes(",learned,"), all); }

// Alerts get labels too (webhook path)
const [s2] = await (async () => { const r = await W.fetch(new Request("https://x/", { method: "POST", headers: { "X-Webhook-Secret": "t", "Content-Type": "application/json" }, body: JSON.stringify({ message: "Test County / EMS DISP", transcription: "STATION 6 STRUCTURE FIRE 100 ELM STREET", timestamp: now, metadata: { callId: 99999, systemRef: 54011, talkgroupRef: 1131, units: [6] } }) }), env, { waitUntil() {} }); return [r.status]; })();
assert.equal(s2, 200);
const alertBody = sq.prepare("SELECT body FROM items WHERE kind = 'alert' AND call_id = '99999'").get().body;
assert.ok(alertBody.includes("🆔 Units: 6 (~Dispatch)"), alertBody);

// Network map: a talkgroup rule moves its radios to another network key; bad input is refused
assert.equal((await rv("radios/network", { rule: "54011/1131", network: "Test Net" }))[0], 200);
assert.equal((await rv("radios/network", { rule: "abc", network: "X" }))[0], 400);
assert.equal((await rv("radios/network", { rule: "5454", network: "sys:1" }))[0], 400);
// (learning counts calls older than 3 minutes and newer than its cursor)
calls.push(mk(Number(kv.get("radio:cursor")) + 1, 6, "NEW NETWORK LINE FROM THE SAME CONSOLE RADIO HERE"));
await run();
assert.ok(row("Test Net|6"), "radio counted under the mapped network");
[st, list] = await rv("radios");
assert.deepEqual(list.networks.map((n) => n.rule + "=" + n.network), ["54011/1131=Test Net"]);
assert.equal((await rv("radios/network", { rule: "54011/1131", remove: true }))[0], 200);

// RADIO_LEARN=off: no learning, no labels
env.RADIO_LEARN = "off";
const before = sq.prepare("SELECT count(*) AS n FROM radio_ids").get().n;
calls.push(mk(Number(kv.get("radio:cursor")) + 2, 555, "555 EN ROUTE TO THE CALL"));
await run();
assert.equal(sq.prepare("SELECT count(*) AS n FROM radio_ids").get().n, before);

fs.unlinkSync("radios_w.mjs");
console.log("radios ok");
