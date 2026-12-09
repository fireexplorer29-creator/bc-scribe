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
  if (u.startsWith("https://api.weather.gov/")) { wxZones = new URL(u).searchParams.get("area"); return new Response(JSON.stringify({ features: [] })); }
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

// Plain settings: saved, validated, normalised, merged over Cloudflare's.
let r = await save({ PAGE_NAME: "Panel Name", AUTO_POST_MAX_PER_HOUR: "12", COVERAGE_COUNTIES: "scioto county, oh;Gallia County, OH ; Boyd County, KY" });
assert.equal(r[0], 200, JSON.stringify(r));
v = await view();
assert.equal(item(v, "PAGE_NAME").value, "Panel Name");
assert.equal(item(v, "PAGE_NAME").source, "panel");
assert.equal(item(v, "COVERAGE_COUNTIES").value, "Scioto County, OH; Gallia County, OH; Boyd County, KY");
const html = await (await W.fetch(new Request("https://x/review", { headers: { Cookie: "scribe_review=rt" } }), env, {})).text();
assert.ok(html.includes("Panel Name · Review"), "the Worker uses the panel value");
for (const [chg, why] of [[{ AUTO_POST_MAX_PER_HOUR: "lots" }, "whole number"], [{ AUTO_POST_MAX_PER_HOUR: "9999" }, "between"], [{ AUTO_POST: "maybe" }, "one of"],
  [{ COVERAGE_COUNTIES: "Atlantis County, OH" }, "not in the county list"], [{ REVIEW_URL: "http://plain.example" }, "https"], [{ NOT_A_SETTING: "1" }, "can't be set"],
  [{ MCP_SECRET: "x" }, "Cloudflare only"], [{ SETTINGS_KEY: "x" }, "Cloudflare only"], [{ ACCESS_AUD: "x" }, "Cloudflare only"], [{ REVIEW_EMAILS: "a@b.c" }, "Cloudflare only"],
  [{ ALERT_URGENT_WORDS: "(unclosed" }, "valid pattern"], [{ FB_PAGE_ID_SEOH: "not-a-number" }, "numeric"], [{ FB_PAGE_ID_MAIN: "123456" }, "can't be set"],
  [{ DISCORD_WEBHOOK_LOG: "https://evil.example/hook" }, "discord.com"]]) {
  const x = await save(chg);
  assert.equal(x[0], 400, JSON.stringify(chg));
  assert.ok(x[1].error.includes(why), `${JSON.stringify(chg)} -> ${x[1].error}`);
}

// Secrets: need SETTINGS_KEY, stored encrypted, never returned, logged without the value.
const noKey = { ...base };
r = await save({ DISCORD_WEBHOOK_LOG: "https://discord.com/api/webhooks/2/abc" }, noKey);
assert.equal(r[0], 400); assert.match(r[1].error, /SETTINGS_KEY/);
r = await save({ FB_PAGES: "SEOH", FB_PAGE_ID_SEOH: "1234567890", FB_PAGE_TOKEN_SEOH: "panel-page-token", FB_PAGE_COUNTIES_SEOH: "Scioto County, OH; Gallia County, OH", FB_PAGE_TITLE_SEOH: "Southeast Ohio" });
assert.equal(r[0], 200, JSON.stringify(r));
const stored = sq.prepare("SELECT value, secret FROM settings WHERE key = 'FB_PAGE_TOKEN_SEOH'").get();
assert.equal(stored.secret, 1);
assert.ok(stored.value.startsWith("v1:") && !stored.value.includes("panel-page-token"), "encrypted at rest");
// The ciphertext is bound to its name: copied under another name it doesn't decrypt.
sq.prepare("INSERT INTO settings (key, value, secret, updated_at) VALUES ('PUSHOVER_TOKEN', ?, 1, 0)").run(stored.value);
v = await view();
assert.ok(!JSON.stringify(v).includes("panel-page-token"), "panel secrets never returned");
assert.equal(item(v, "FB_PAGE_TOKEN_SEOH").set, true);
assert.ok(v.page_list.some((p) => p.key === "SEOH" && p.ready && p.counties === 2));
fbTokens = [];
r = await rv("settings/test-page", { page: "SEOH" });
assert.equal(r[1].ok, true, JSON.stringify(r));
assert.deepEqual(fbTokens, ["panel-page-token"], "the Worker decrypts and uses the saved token");
const hist = (await rv("settings/history"))[1].history;
assert.ok(hist.some((h) => h.key === "FB_PAGE_TOKEN_SEOH" && h.action === "secret set" && h.new == null));
assert.ok(!JSON.stringify(hist).includes("panel-page-token"));
assert.equal(sq.prepare("SELECT COUNT(*) AS n FROM settings_history WHERE key = 'PUSHOVER_TOKEN'").get().n, 0);
// A wrong SETTINGS_KEY can't read them (the Worker falls back to Cloudflare's values).
fbTokens = [];
r = await rv("settings/test-page", { page: "SEOH" }, { ...env, SETTINGS_KEY: "z".repeat(40) });
assert.equal(r[1].ok, false);
assert.deepEqual(fbTokens, []);

// Routing preview uses the panel's Pages.
r = await rv("settings/preview?counties=" + encodeURIComponent("Gallia County, OH;Boyd County, KY"));
assert.deepEqual(r[1].preview.map((x) => x.pages.join("+")), ["Southeast Ohio", "Panel Name"]); // Boyd: no Page lists it, so the main Page
assert.match(r[1].preview[0].auto_post, /^no/);

// An address that receives a secret changes only with that secret.
r = await save({ CLAUDE_FIRE_URL: "https://evil.example/collect" });
assert.equal(r[0], 400); assert.match(r[1].error, /again with the new address/);
r = await save({ TLR_HOST: "https://evil.example" });
assert.equal(r[0], 400);
r = await save({ CLAUDE_FIRE_URL: "https://api.example/fire" }); // same address as Cloudflare's: allowed alone
assert.equal(r[0], 200, JSON.stringify(r));
r = await save({ CLAUDE_FIRE_URL: "https://new.example/fire", CLAUDE_FIRE_TOKEN: "new-token" });
assert.equal(r[0], 200, JSON.stringify(r));
// Clearing the panel secret must not hand Cloudflare's secret to the panel address.
r = await save({ CLAUDE_FIRE_TOKEN: "" });
assert.equal(r[0], 400); assert.match(r[1].error, /clear .* too/);
// Even with a panel address and no panel secret in D1 (written some other way), Cloudflare's token is not merged in.
{
  const row = sq.prepare("SELECT * FROM settings WHERE key = 'CLAUDE_FIRE_TOKEN'").get();
  sq.prepare("DELETE FROM settings WHERE key = 'CLAUDE_FIRE_TOKEN'").run();
  await save({ CLAUDE_FIRE_TOKEN: "" }); // reloads the settings cache (nothing to clear now)
  const body = JSON.stringify(await (await W.fetch(new Request("https://x/status", { headers: { "X-Status-Secret": "t" } }), env, {})).json());
  assert.match(body, /"CLAUDE_FIRE":"MISSING"/, "panel address alone gets no Cloudflare token: " + body.slice(0, 300));
  const cols = Object.keys(row); sq.prepare(`INSERT INTO settings (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`).run(...cols.map((c) => row[c]));
  await save({ CLAUDE_FIRE_TOKEN: "" }).catch(() => {}); // reload the cache again (refused: the address differs)
  const body2 = JSON.stringify(await (await W.fetch(new Request("https://x/status", { headers: { "X-Status-Secret": "t" } }), env, {})).json());
  assert.match(body2, /"CLAUDE_FIRE":"set"/);
}

// SETTINGS_LOCK pins a setting to Cloudflare; SETTINGS_PANEL=off ignores the panel.
const locked = { ...env, SETTINGS_LOCK: "PAGE_NAME, AUTO_POST" };
r = await save({ AUTO_POST: "on" }, locked);
assert.equal(r[0], 400); assert.match(r[1].error, /locked/);
v = await view(locked);
assert.equal(item(v, "PAGE_NAME").value, "Cloudflare Name");
assert.equal(item(v, "PAGE_NAME").locked, true);
const off = { ...env, SETTINGS_PANEL: "off" };
const html2 = await (await W.fetch(new Request("https://x/review", { headers: { Cookie: "scribe_review=rt" } }), off, {})).text();
assert.ok(html2.includes("Cloudflare Name · Review"));

// Writes need Cloudflare Access when it is set up (the token fallback is read-only then).
const accessEnv = { ...env, ACCESS_TEAM: "team", ACCESS_AUD: "aud", REVIEW_TOKEN_FALLBACK: "on" };
v = await view(accessEnv);
assert.equal(v.can_write, false);
r = await rv("publish", { id: 1 }, accessEnv);
assert.equal(r[0], 403, "token fallback cannot publish when Access is set up"); assert.match(r[1].error, /Read only/);
r = await rv("discard", { id: 1 }, accessEnv);
assert.equal(r[0], 403);
r = await rv("stats?refresh=1", null, accessEnv);
assert.equal(r[0], 403, "token fallback cannot start a stats refresh through GET");
r = await rv("prayers?scan=start", null, accessEnv);
assert.equal(r[0], 403, "token fallback cannot start a prayer scan through GET");
r = await save({ PAGE_NAME: "Nope" }, accessEnv);
assert.equal(r[0], 403);
// Cross-site requests are refused as for every review API call.
const cs = await W.fetch(new Request("https://x/review/api/settings/save", { method: "POST", headers: { Cookie: "scribe_review=rt", "Content-Type": "application/json", Origin: "https://evil.example", "X-Scribe": "1" }, body: JSON.stringify({ changes: { PAGE_NAME: "x" } }) }), env, {});
assert.equal(cs.status, 403);

// Clearing falls back to Cloudflare.
r = await save({ PAGE_NAME: null });
assert.equal(r[0], 200);
assert.equal(item(await view(), "PAGE_NAME").source, "cloudflare");

// A secret nothing can decrypt is reported (the swapped one above, and every secret under a wrong key).
v = await view();
assert.deepEqual(v.unreadable, ["PUSHOVER_TOKEN"]);
assert.equal(item(v, "PUSHOVER_TOKEN").unreadable, true);
assert.ok(!item(v, "FB_PAGE_TOKEN_SEOH").unreadable);
v = await view({ ...env, SETTINGS_KEY: "z".repeat(40) });
assert.ok(v.unreadable.includes("FB_PAGE_TOKEN_SEOH"));
const setupHtml = async (e) => (await W.fetch(new Request("https://x/review/setup", { headers: { Cookie: "scribe_review=rt" } }), e, {})).text();
assert.match(await setupHtml({ ...env, SETTINGS_KEY: "z".repeat(40) }), /Secrets that can&#39;t be read|Secrets that can't be read/);
sq.prepare("DELETE FROM settings WHERE key = 'PUSHOVER_TOKEN'").run();

// Key rotation: new key in SETTINGS_KEY, previous one in SETTINGS_KEY_OLD; the cron re-encrypts everything.
const NEW = "n".repeat(44);
const rot = { ...env, SETTINGS_KEY: NEW, SETTINGS_KEY_OLD: KEY };
const before = sq.prepare("SELECT key, value FROM settings WHERE secret = 1 ORDER BY key").all();
assert.ok(before.length >= 2);
v = await view(rot);
assert.equal(v.rotating, before.length);
assert.deepEqual(v.unreadable, []);
fbTokens = [];
assert.equal((await rv("settings/test-page", { page: "SEOH" }, rot))[1].ok, true, "readable with the old key meanwhile");
assert.deepEqual(fbTokens, ["panel-page-token"]);
r = await save({ DISCORD_WEBHOOK_LOG: "https://discord.com/api/webhooks/3/new" }, rot); // new saves use the new key
assert.equal(r[0], 200);
await cron(rot);
const after = sq.prepare("SELECT key, value FROM settings WHERE secret = 1 ORDER BY key").all();
for (const b of before) assert.notEqual(after.find((x) => x.key === b.key).value, b.value, "re-encrypted " + b.key);
assert.match(await setupHtml(rot), /Delete the SETTINGS_KEY_OLD secret now/);
assert.ok((await rv("settings/history"))[1].history.some((h) => h.action === "re-encrypted with the new SETTINGS_KEY" && h.by === "worker"));
// Old key removed: everything still reads; SETTINGS_KEY_OLD can't be set from the panel.
const fresh = { ...env, SETTINGS_KEY: NEW };
v = await view(fresh);
assert.deepEqual(v.unreadable, []);
assert.equal(v.rotating, 0);
fbTokens = [];
assert.equal((await rv("settings/test-page", { page: "SEOH" }, fresh))[1].ok, true);
assert.deepEqual(fbTokens, ["panel-page-token"]);
assert.equal((await rv("settings/test-page", { page: "SEOH" }, { ...env, SETTINGS_KEY: KEY }))[1].ok, false, "the old key alone no longer reads them");
assert.equal((await save({ SETTINGS_KEY_OLD: "x".repeat(40) }, fresh))[0], 400);
env = fresh;

// Copy Cloudflare's values into the panel: plain values and secrets (encrypted in the Worker), never Cloudflare-only
// ones; an invalid value is skipped and reported; afterwards they are listed as safe to delete from Cloudflare.
const cfEnv = { ...env, AUTO_POST: "on", PUSHOVER_USER: "cf-pushover-user", AUTO_POST_MAX_PER_DAY: "99999", STREETS: "off" };
v = await view(cfEnv);
assert.ok(v.importable.includes("PAGE_NAME") && v.importable.includes("DISCORD_WEBHOOK_URL") && v.importable.includes("PUSHOVER_USER"));
assert.ok(!v.importable.some((k) => ["MCP_SECRET", "TLR_SECRET", "REVIEW_TOKEN", "SETTINGS_KEY", "STREETS", "CLAUDE_FIRE_URL"].includes(k)), v.importable.join());
r = await rv("settings/import", {}, cfEnv);
assert.equal(r[0], 200, JSON.stringify(r));
assert.ok(r[1].copied.includes("AUTO_POST") && r[1].copied.includes("PUSHOVER_USER") && r[1].copied.includes("PAGE_NAME"));
assert.deepEqual(r[1].skipped.map((x) => x.key), ["AUTO_POST_MAX_PER_DAY"]);
assert.ok(!JSON.stringify(r[1]).includes("cf-pushover-user") && !JSON.stringify(r[1]).includes("cf-secret-value"));
const pu = sq.prepare("SELECT value, secret FROM settings WHERE key = 'PUSHOVER_USER'").get();
assert.ok(pu.secret === 1 && !pu.value.includes("cf-pushover-user"));
assert.equal(sq.prepare("SELECT value FROM settings WHERE key = 'AUTO_POST'").get().value, "on");
assert.equal(sq.prepare("SELECT COUNT(*) AS n FROM settings WHERE key IN ('MCP_SECRET', 'TLR_SECRET', 'STREETS')").get().n, 0);
v = await view(cfEnv);
assert.deepEqual(v.importable, ["AUTO_POST_MAX_PER_DAY"]);
assert.ok(v.redundant.includes("AUTO_POST") && v.redundant.includes("PUSHOVER_USER") && v.redundant.includes("PAGE_NAME"));
// After deleting them from Cloudflare the Worker still uses the same values.
const trimmed = { ...env }; delete trimmed.PAGE_NAME; delete trimmed.DISCORD_WEBHOOK_URL;
const html3 = await (await W.fetch(new Request("https://x/review", { headers: { Cookie: "scribe_review=rt" } }), trimmed, {})).text();
assert.ok(html3.includes("Cloudflare Name · Review"), "PAGE_NAME now comes from the panel");
assert.equal(item(await view(trimmed), "DISCORD_WEBHOOK_URL").source, "panel");

// Weather: with WX_COUNTIES empty the coverage counties are checked, as NWS county codes.
kv.clear();
await cron({ ...env, WEATHER: "on" });
assert.equal(wxZones, "OH,KY");

// Bot rules and categories: validated, handed to the bot by get_work as owner_settings (with the Worker's auto-post
// settings, county lists and Pages); sensitive categories can't auto-post; contradictions are reported with a fix.
for (const [chg, why] of [[{ CATEGORY_MEDICAL: "auto" }, "one of"], [{ CATEGORY_SUICIDE: "post" }, "can't be set"], [{ STORM_THRESHOLD: "five" }, "expected form"],
  [{ SERIOUS_AUTO_POST: "always" }, "one of"]]) {
  r = await save(chg); assert.equal(r[0], 400, JSON.stringify(chg)); assert.ok(JSON.stringify(r[1]).includes(why), JSON.stringify(r[1]));
}
r = await save({ CATEGORY_STRUCTURE_FIRE: "auto", CATEGORY_MEDICAL: "post", STORM_THRESHOLD: "5 / 4 / 3", ROAD_BLOCK_POST: "extended",
  COVERAGE_COUNTIES: "Scioto County, OH; Boyd County, KY", AUTO_POST_COUNTIES: "Scioto County, OH; Pike County, KY", WX_COUNTIES: "OHC145=Scioto County, OH" });
assert.equal(r[0], 200, JSON.stringify(r));
const mcp = async (name) => { const res = await W.fetch(new Request("https://x/mcp/s", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } }) }), env, {});
  return JSON.parse((await res.json()).result.content[0].text); };
const os = (await mcp("get_work")).owner_settings;
assert.equal(os.ROAD_BLOCK_POST, "extended");
assert.equal(os.STORM_THRESHOLD, "5 / 4 / 3");
assert.deepEqual(os.CATEGORIES, { structure_fire: "auto", medical: "post" });
assert.equal(os.AUTO_POST_COUNTIES, "Scioto County, OH; Pike County, KY");
assert.equal(os.DRAFT_ONLY_COUNTIES, "every county not in AUTO_POST_COUNTIES");
assert.ok(!("SERIOUS_AUTO_POST" in os), "a rule not set here follows LOCALRULES.md");
assert.ok(!("AUTO_POST_DELAY_MINUTES" in os), "an unset delay never replaces LOCALRULES.md's");
// gas_leak_hazmat was split in two: a value saved under the old name applies to both new categories unless they have their own.
sq.prepare("INSERT INTO settings (key, value, secret, updated_at, updated_by) VALUES ('CATEGORY_GAS_LEAK_HAZMAT', 'skip', 0, 1, 'owner')").run();
r = await save({ CATEGORY_HAZMAT: "auto" });
assert.equal(r[0], 200, JSON.stringify(r));
const osg = (await mcp("get_work")).owner_settings;
assert.equal(osg.CATEGORIES.gas_leak, "skip");
assert.equal(osg.CATEGORIES.hazmat, "auto");
assert.ok(!("gas_leak_hazmat" in osg.CATEGORIES));
r = await save({ AUTO_POST_COUNTIES: null });
const os2 = (await mcp("get_work")).owner_settings;
assert.ok(!("AUTO_POST_COUNTIES" in os2) && !("DRAFT_ONLY_COUNTIES" in os2), "no county list set: LOCALRULES.md's list applies, never 'all'");
assert.equal(os2.AUTO_POST, "on", "AUTO_POST is always the Worker's real switch");
r = await save({ AUTO_POST_COUNTIES: "Scioto County, OH; Pike County, KY" });
assert.ok(!JSON.stringify(os).includes("cf-") && !JSON.stringify(os).includes("webhooks"), "no secrets");
v = await view();
assert.equal(item(v, "SERIOUS_AUTO_POST").rules, true);
assert.equal(item(v, "SERIOUS_AUTO_POST").def, null);
const chk = v.checks.find((c) => c.text.includes("auto-post but aren't"));
assert.ok(chk && chk.text.includes("Pike County, KY"));
assert.deepEqual(chk.fix, { key: "COVERAGE_COUNTIES", value: "Scioto County, OH; Boyd County, KY; Pike County, KY" });
assert.deepEqual(v.checks.find((c) => c.text.includes("without weather")).fix, { key: "WX_COUNTIES", value: null });
for (let i = 0; i < 5 && v.checks.some((c) => c.fix); i++) { const c = v.checks.find((x) => x.fix); assert.equal((await save({ [c.fix.key]: c.fix.value }))[0], 200); v = await view(); }
assert.equal(v.checks.length, 0, JSON.stringify(v.checks));
assert.ok(item(v, "COVERAGE_COUNTIES").value.includes("Pike County, KY") && item(v, "WX_COUNTIES").source === "default");

// NWS alert picker: per-type modes, never Special Weather Statements, de-duped, all-off stores "none".
r = await save({ WX_POST_EVENTS: "Special Weather Statement=auto" }); assert.equal(r[0], 400);
r = await save({ WX_POST_EVENTS: "Tornado Warning=sometimes" }); assert.equal(r[0], 400);
r = await save({ WX_POST_EVENTS: "Flood Warning=auto; flood warning=draft; Red Flag Warning=draft" }); assert.equal(r[0], 200);
assert.equal(item(await view(), "WX_POST_EVENTS").value, "Flood Warning=auto; Red Flag Warning=draft");
assert.ok(Array.isArray(item(await view(), "WX_POST_EVENTS").catalog));
r = await save({ WX_POST_EVENTS: "Flood Warning=off" }); assert.equal(r[0], 200);
assert.equal(item(await view(), "WX_POST_EVENTS").value, "none");
console.log("settings: all checks passed");
