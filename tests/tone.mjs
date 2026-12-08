// Tone-first alerts: the webhook arrives before the transcript. The Worker waits (TONE_WAIT_MINUTES, default 2)
// for the transcript, then saves it with the real text, or as tones-only so the page is never lost.
import assert from "node:assert";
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
globalThis.fetch = async (u) => {
  u = String(u);
  if (u.includes("/api/public/v1/transcripts")) return new Response(JSON.stringify({ results: calls }), { status: 200 });
  return new Response("no", { status: 500 });
};
const env = { DB, SEEN, MCP_SECRET: "s", TLR_SECRET: "t", TLR_HOST: "https://tlr", TLR_API_KEY: "k", POLL: "on",
  POLL_TALKGROUPS: "OTHER-TG", POLL_KEYWORDS: "structure fire", STREETS: "off", NOTIFY: "off", WEATHER: "off", CLEANUP: "off" };
const run = async () => { await new Promise((res) => { const p = []; W.scheduled({}, env, { waitUntil: (x) => p.push(x) }); Promise.all(p).then(res); }); };
const hook = async (callId, transcription) => (await W.fetch(new Request("https://x/", { method: "POST", headers: { "X-Webhook-Secret": "t" },
  body: JSON.stringify({ message: "Raleigh WV / Beckley Fire", timestamp: Date.now(), transcription, metadata: { callId, talkgroupLabel: "Beckley Fire", systemLabel: "Raleigh WV" } }) }), env, { waitUntil() {} })).json();
const alerts = () => sq.prepare("SELECT call_id, body FROM items WHERE kind = 'alert' ORDER BY id").all();
const call = (callId, transcript, ago = 0) => ({ callId, timestamp: Date.now() - ago, talkgroupLabel: "Beckley Fire", systemLabel: "Raleigh WV", transcript });
env.TALKGROUPS = "Beckley Fire"; // the webhook accepts the channel; the poller's own list (POLL_TALKGROUPS) does not have it

// 1. Empty transcript: deferred, not saved as "unreadable".
let r = await hook(501, "");
assert.ok(r.deferred, "empty transcript deferred: " + JSON.stringify(r));
r = await hook(502, "TONES DETECTED - NO VOICE");
assert.ok(r.deferred, "tone placeholder deferred");
assert.equal(alerts().length, 0);

// 2. Still no transcript after a minute: keeps waiting.
calls = [call(501, ""), call(502, "")];
await run();
assert.equal(alerts().length, 0, "nothing saved while waiting");

// 3. The transcript arrives: saved with the real text, though the channel isn't in POLL_TALKGROUPS and has no keyword.
calls = [call(501, "ENGINE 1 RESPOND TO A PEDESTRIAN STRUCK AT EWART AVENUE"), call(502, "")];
await run();
let a = alerts();
assert.equal(a.length, 1);
assert.match(a[0].body, /PEDESTRIAN STRUCK AT EWART/);
assert.doesNotMatch(a[0].body, /unreadable/);

// 4. Waited past TONE_WAIT_MINUTES with nothing: saved as tones-only.
sq.prepare("UPDATE pending_tones SET at = ? WHERE call_id = '502'").run(Date.now() - 3 * 60000);
await run();
a = alerts();
assert.equal(a.length, 2);
assert.match(a[1].body, /no transcript came through within 2 minutes/);
assert.equal(sq.prepare("SELECT COUNT(*) n FROM pending_tones").get().n, 0, "waiting list emptied");

// 5. A waiting call ThinLine no longer lists is saved from what the webhook sent.
await hook(503, "");
sq.prepare("UPDATE pending_tones SET at = ? WHERE call_id = '503'").run(Date.now() - 3 * 60000);
calls = [];
await run();
a = alerts();
assert.equal(a.length, 3);
assert.match(a[2].body, /Beckley Fire/);

// 6. Repeats never duplicate, and a real transcript in the webhook is saved at once.
await run();
assert.equal(alerts().length, 3);
r = await hook(504, "STATION 1 RESPOND TO A STRUCTURE FIRE");
assert.ok(!r.deferred);
assert.equal(alerts().length, 4);
// A structure fire page is stored urgent (get_work hands it out first); a medical page is not.
{
  const u = sq.prepare("SELECT urgent FROM items WHERE call_id = '504'").get();
  assert.equal(u && u.urgent, 1, "structure fire alert stored urgent");
  await hook(505, "MED 4 RESPOND TO 1200 MAIN STREET FOR A FALL");
  assert.equal(sq.prepare("SELECT urgent FROM items WHERE call_id = '505'").get().urgent, 0, "medical alert not urgent");
}
console.log("tone ok");
