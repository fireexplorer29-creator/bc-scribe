// NWS alert posts (WX_POST): official alerts become cleaned-up posts the Worker owns; updates, cancels and ends
// become UPDATE lines on the same post; Special Weather Statements, test messages and unconfirmed alerts never post;
// the bot never sees or edits them.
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

const H = 3600000, now = Date.now(), iso = (ms) => new Date(ms).toISOString();
let active = [], byId = new Map(), areas = null, fbPosts = new Map(), fbN = 0, published = [];
const feature = (id, props) => { const f = { id: "https://api.weather.gov/alerts/" + id, properties: { id, status: "Actual", messageType: "Alert", sender: "w-nws.webmaster@noaa.gov", senderName: "NWS Wilmington OH", sent: iso(Date.now()), references: [], ...props } }; byId.set(id, f); return f; };
globalThis.fetch = async (u, init = {}) => {
  const url = new URL(String(u));
  if (url.host === "api.weather.gov") {
    if (url.pathname === "/alerts/active") { areas = url.searchParams.get("area"); return Response.json({ features: active }); }
    const f = byId.get(decodeURIComponent(url.pathname.replace("/alerts/", "")));
    return f ? Response.json(f) : new Response("{}", { status: 404 });
  }
  if (url.host === "graph.facebook.com") {
    const path = url.pathname.replace(/^\/v[\d.]+\//, "");
    const body = new URLSearchParams(init.body ? String(init.body) : "");
    if (init.method === "GET") return Response.json({ message: fbPosts.get(path) || "", permalink_url: "https://fb/" + path });
    if (/\/feed$/.test(path)) { const id = "P_" + (++fbN); fbPosts.set(id, body.get("message")); published.push([path.split("/")[0], body.get("message")]); return Response.json({ id }); }
    fbPosts.set(path, body.get("message")); return Response.json({ success: true });
  }
  return new Response("{}");
};
const env = { DB, SEEN, MCP_SECRET: "s", REVIEW_TOKEN: "rt", AUTO_POST: "on", WX_POST: "auto",
  WX_COUNTIES: "OHC001=Adams County, OH;OHC131=Pike County, OH;KYC019=Boyd County, KY",
  AUTO_POST_COUNTIES: "Adams County, OH; Pike County, OH; Boyd County, KY",
  FB_PAGE_ID: "MAIN", FB_PAGE_TOKEN: "t1", FB_PAGE_COUNTIES: "Boyd County, KY", FB_PAGES: "SEOH", FB_PAGE_ID_SEOH: "SEOH", FB_PAGE_TOKEN_SEOH: "t2", FB_PAGE_COUNTIES_SEOH: "Adams County, OH; Pike County, OH" };
const cron = async () => { kv.delete("wx:at"); const p = []; W.scheduled({}, env, { waitUntil: (x) => p.push(x) }); await Promise.all(p); };
const mcp = async (name, args) => { const r = await W.fetch(new Request("https://x/mcp", { method: "POST", headers: { Authorization: "Bearer s" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), env, {}); const j = await r.json(); const t = j.result.content[0].text; return j.result.isError ? "ERR " + t : JSON.parse(t); };
const post = (id) => sq.prepare("SELECT * FROM posts WHERE id = ?").get(id);
const posts = () => sq.prepare("SELECT * FROM posts ORDER BY id").all();

const SVR_DESC = `The National Weather Service in Wilmington has issued a

* Severe Thunderstorm Warning for...
  Southwestern Adams County in south central Ohio...

* Until 915 PM EST.

* At 841 PM EST, a severe thunderstorm was located over Peebles,
  moving east at 35 mph.

  HAZARD...60 mph wind gusts and quarter size hail.

  SOURCE...Radar indicated.

  IMPACT...Hail damage to vehicles is expected. Expect wind damage to
           roofs, siding, and trees.

* Locations impacted include...
  West Union, Peebles, and Seaman.`;
const SVR_INSTR = `PRECAUTIONARY/PREPAREDNESS ACTIONS...

For your protection move to an interior room on the lowest floor of a
building.

&&`;

// A Special Weather Statement and a test message never post; a severe thunderstorm warning publishes at once.
active = [
  feature("sps1", { event: "Special Weather Statement", ends: iso(now + H), geocode: { UGC: ["OHC001"], SAME: ["039001"] }, description: "A strong thunderstorm will impact Adams County." }),
  feature("tst1", { event: "Tornado Warning", status: "Test", ends: iso(now + H), geocode: { UGC: ["OHC001"], SAME: ["039001"] }, description: "Test." }),
  feature("svr1", { event: "Severe Thunderstorm Warning", ends: iso(now + H), geocode: { UGC: ["OHC001"], SAME: ["039001"] }, description: SVR_DESC, instruction: SVR_INSTR }),
];
await cron();
assert.equal(areas, "OH,KY");
assert.equal(posts().length, 1, "only the warning becomes a post");
const p1 = posts()[0];
assert.equal(p1.state, "published"); assert.equal(p1.published_by, "nws"); assert.equal(p1.last_by, "nws");
const t1 = p1.text;
assert.match(t1.split("\n")[0], /^⛈️ Severe Thunderstorm Warning · Adams County, OH · Until \d{1,2}:\d\d [AP]M(?: [A-Z][a-z]+day)?$/);
assert.match(t1, /The National Weather Service in Wilmington has issued a Severe Thunderstorm Warning for Adams County, OH until/);
assert.match(t1, /Areas: Southwestern Adams County in south central Ohio\./);
assert.match(t1, /At 8:41 PM, a severe thunderstorm was located over Peebles, moving east at 35 mph\./);
assert.match(t1, /Hazard: 60 mph wind gusts and quarter size hail\./);
assert.match(t1, /Impact: Hail damage to vehicles is expected\. Expect wind damage to roofs, siding, and trees\./);
assert.match(t1, /Locations impacted include: West Union, Peebles, and Seaman\./);
assert.match(t1, /For your protection move to an interior room on the lowest floor of a building\./);
assert.ok(!/\*|\.\.\.|&&|EST|PRECAUTIONARY|has issued a\n/.test(t1), "no NWS formatting left: " + t1);
assert.ok(t1.endsWith("Source: National Weather Service (weather.gov)."));
assert.deepEqual(published.map((x) => x[0]), ["SEOH"], "routed to the Page whose counties it covers");

// The bot never sees it and cannot touch it.
const pl = await mcp("post_list", {});
assert.equal(pl.posts.length, 0);
assert.match(await mcp("post_update", { id: p1.id, version: p1.version, text: "x" }), /^ERR .*NWS alert post/);

// Same alert again: nothing changes. An NWS update extending it: one UPDATE line on the live post.
await cron();
assert.equal(post(p1.id).version, p1.version);
active = [feature("svr2", { event: "Severe Thunderstorm Warning", messageType: "Update", ends: iso(now + 2 * H), references: [{ identifier: "svr1" }], geocode: { UGC: ["OHC001"], SAME: ["039001"] }, description: SVR_DESC })];
await cron();
assert.equal(posts().length, 1);
assert.match(post(p1.id).text, /UPDATE \d{1,2}:\d\d [AP]M: The Severe Thunderstorm Warning has been extended until \d{1,2}:\d\d [AP]M(?: [A-Z][a-z]+day)?\.\n\nSource: National Weather Service/);
assert.equal(fbPosts.get(post(p1.id).fb_id), post(p1.id).text, "the live post was edited on Facebook");
// Cancelled: a last line, and the chain is closed.
active = [feature("svr3", { event: "Severe Thunderstorm Warning", messageType: "Cancel", ends: iso(now + 2 * H), references: [{ identifier: "svr2" }], geocode: { UGC: ["OHC001"], SAME: ["039001"] }, description: "The storm has weakened." })];
await cron();
assert.match(post(p1.id).text, /The National Weather Service has cancelled the Severe Thunderstorm Warning\./);
const v = post(p1.id).version; await cron(); assert.equal(post(p1.id).version, v, "closed: no more lines");

// A watch with an all-caps county list: the first sentence covers it; two Pages get it; a county drops out.
active = [feature("wat1", { event: "Severe Thunderstorm Watch", senderName: "NWS Wilmington OH", ends: iso(now + 3 * H), geocode: { UGC: ["OHC001", "OHC131", "KYC019"], SAME: ["039001", "039131", "021019"] },
  description: "SEVERE THUNDERSTORM WATCH 615 REMAINS VALID UNTIL 2 AM EST MONDAY FOR THE\nFOLLOWING AREAS\n\nIN OHIO THIS WATCH INCLUDES 2 COUNTIES\n\nADAMS PIKE" })];
published = [];
await cron();
const w = posts().at(-1);
assert.match(w.text, /^⛈️ Severe Thunderstorm Watch · Adams and Pike counties, OH, and Boyd County, KY · Until/);
assert.ok(!/REMAINS VALID|ADAMS PIKE/.test(w.text));
assert.deepEqual(published.map((x) => x[0]).sort(), ["MAIN", "SEOH"]);
active = [feature("wat2", { event: "Severe Thunderstorm Watch", messageType: "Update", ends: iso(now + 3 * H), references: [{ identifier: "wat1" }], geocode: { UGC: ["OHC001", "OHC131"], SAME: ["039001", "039131"] }, description: "SEVERE THUNDERSTORM WATCH 615 REMAINS VALID" })];
await cron();
assert.match(post(w.id).text, /The Severe Thunderstorm Watch has been cancelled for Boyd County, KY\./);
assert.match(post(w.id).text.split("\n")[0], /· Adams and Pike counties, OH ·/);
// Gone from the list after its end time: "has expired".
sq.prepare("UPDATE wx_posts SET ends = ? WHERE post_id = ?").run(now - 60000, w.id);
active = [];
await cron();
assert.match(post(w.id).text, /The Severe Thunderstorm Watch has expired\./);

// One SPC watch issued by two offices: one post. Office 1 covers the Ohio counties (Southeast Ohio Page); office 2's part
// of the same watch (same VTEC number) adds Boyd County, KY later: an UPDATE line, and the post goes to that Page too.
published = [];
const vtec = (o) => [`/O.NEW.${o}.TO.A.0700.261207T0100Z-261207T0700Z/`];
active = [feature("tw1", { event: "Tornado Watch", ends: iso(now + 4 * H), parameters: { VTEC: vtec("KILN") }, geocode: { UGC: ["OHC001"], SAME: ["039001"] }, description: "TORNADO WATCH 700 IS IN EFFECT UNTIL 2 AM EST" }),
  feature("tw2", { event: "Tornado Watch", ends: iso(now + 4 * H), parameters: { VTEC: vtec("KILN") }, geocode: { UGC: ["OHC131"], SAME: ["039131"] }, description: "TORNADO WATCH 700 IS IN EFFECT UNTIL 2 AM EST" })];
await cron();
const tw = posts().at(-1);
assert.match(tw.text, /^🌪️ Tornado Watch · Adams and Pike counties, OH · Until/);
assert.match(tw.text, /The National Weather Service has issued a Tornado Watch for Adams and Pike counties, OH until/);
assert.deepEqual(published.map((x) => x[0]), ["SEOH"]);
const nTw = posts().length;
active.push(feature("tw3", { event: "Tornado Watch", senderName: "NWS Charleston WV", ends: iso(now + 4 * H), parameters: { VTEC: vtec("KRLX") }, geocode: { UGC: ["KYC019"], SAME: ["021019"] }, description: "TORNADO WATCH 700 IS IN EFFECT UNTIL 2 AM EST" }));
await cron();
assert.equal(posts().length, nTw, "same watch: no second post");
assert.match(post(tw.id).text, /UPDATE \d{1,2}:\d\d [AP]M: The Tornado Watch now also includes Boyd County, KY\./);
assert.match(post(tw.id).text.split("\n")[0], /· Adams and Pike counties, OH, and Boyd County, KY ·/);
assert.deepEqual(published.map((x) => x[0]), ["SEOH", "MAIN"], "copy posted on the Page for the new county");
// A different watch number is its own post.
active.push(feature("tw4", { event: "Tornado Watch", ends: iso(now + 4 * H), parameters: { VTEC: ["/O.NEW.KILN.TO.A.0701.261207T0100Z-261207T0700Z/"] }, geocode: { UGC: ["OHC001"], SAME: ["039001"] }, description: "TORNADO WATCH 701" }));
await cron();
assert.equal(posts().length, nTw + 1);
active = []; sq.prepare("UPDATE wx_posts SET ends = ?").run(now - 60000); await cron();

// Not confirmed when fetched again by its id: never posted. A zone-based winter alert matches by county FIPS,
// but only posts when chosen in WX_POST_EVENTS.
const n0 = posts().length;
active = [feature("tor1", { event: "Tornado Warning", ends: iso(now + H), geocode: { UGC: ["OHC001"], SAME: ["039001"] }, description: "Tornado." })];
byId.get("tor1").properties = { ...byId.get("tor1").properties }; byId.set("tor1", { ...byId.get("tor1"), properties: { ...byId.get("tor1").properties, status: "Exercise" } });
await cron();
assert.equal(posts().length, n0, "unconfirmed alert not posted");
active = [feature("wsw1", { event: "Winter Storm Warning", ends: iso(now + 12 * H), geocode: { UGC: ["OHZ093"], SAME: ["039001"] }, description: "* WHAT...Heavy snow. Total snow accumulations of 6 to 9 inches.\n\n* WHERE...Adams County." })];
await cron();
assert.equal(posts().length, n0, "winter storm warnings are off by default");
env.WX_POST_EVENTS = "Winter Storm Warning";
await cron();
const ws = posts().at(-1);
assert.match(ws.text, /^❄️ Winter Storm Warning · Adams County, OH/);
assert.match(ws.text, /What: Heavy snow\. Total snow accumulations of 6 to 9 inches\./);
// A county outside AUTO_POST_COUNTIES, or draft mode: a private draft.
env.WX_POST = "draft"; env.WX_POST_EVENTS = "Flood Warning";
active = [feature("flw1", { event: "Flood Warning", ends: iso(now + 12 * H), geocode: { UGC: ["OHC131"], SAME: ["039131"] }, description: "* WHAT...Flooding caused by excessive rainfall." })];
await cron();
assert.equal(posts().at(-1).state, "draft");
// Per-alert mode: each chosen type can be a draft or auto-post on its own; WX_POST stays the master switch.
env.WX_POST = "auto"; env.WX_POST_EVENTS = "Flood Warning=draft; Tornado Warning=auto";
active = [feature("flw2", { event: "Flood Warning", ends: iso(now + 12 * H), geocode: { UGC: ["OHC001"], SAME: ["039001"] }, description: "* WHAT...Flooding caused by excessive rainfall." })];
await cron();
assert.equal(posts().at(-1).state, "draft", "Flood Warning=draft stays a draft");
active = [feature("tor2", { event: "Tornado Warning", ends: iso(now + H), geocode: { UGC: ["OHC001"], SAME: ["039001"] }, description: "Tornado." })];
await cron();
assert.match(posts().at(-1).text, /Tornado Warning/); assert.notEqual(posts().at(-1).state, "draft", "Tornado Warning=auto publishes");
const nOff = posts().length;
env.WX_POST = "off"; active = [feature("tor3", { event: "Tornado Warning", ends: iso(now + H), geocode: { UGC: ["OHC001"], SAME: ["039001"] }, description: "Tornado." })];
await cron();
assert.equal(posts().length, nOff, "WX_POST off posts nothing");
env.WX_POST = "draft";
// The review page's weather banner still works alongside.
const lst = await (await W.fetch(new Request("https://x/review/api/list", { headers: { cookie: "scribe_review=rt", "X-Scribe": "1" } }), env, {})).json();
assert.ok(lst.draft.some((p) => /Flood Warning/.test(p.text)));
console.log("nws ok");
