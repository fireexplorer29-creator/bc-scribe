import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const source = readFileSync(new URL("../worker/worker.js", import.meta.url));
const { default: worker } = await import("data:text/javascript;base64," + source.toString("base64"));
const sql = new DatabaseSync(":memory:");

function statement(query, args = []) {
  return {
    query, args,
    bind: (...values) => statement(query, values),
    async first() { return sql.prepare(query).get(...args) ?? null; },
    async all() { return { results: sql.prepare(query).all(...args) }; },
    async run() { return sql.prepare(query).run(...args); },
  };
}

const values = new Map();
const env = {
  DB: {
    prepare: statement,
    async batch(statements) {
      return Promise.all(statements.map(item => item.run()));
    },
  },
  SEEN: {
    async get(key) { return values.get(key) ?? null; },
    async put(key, value) { values.set(key, String(value)); },
    async delete(key) { values.delete(key); },
    async list() { return { keys: [] }; },
  },
  TIMEZONE: "America/Chicago",
  COVERAGE_COUNTIES: "Brazoria County, TX",
  AUTO_POST_COUNTIES: "Brazoria County, TX",
  AUTO_POST: "off",
  TLR_SECRET: "test-webhook",
  MCP_SECRET: "test-connector",
  TLR_HOST: "https://thinline.invalid",
  TLR_API_KEY: "synthetic",
  TALKGROUPS: "Alvin FD Primary",
  POLL: "on",
  STREETS: "off",
  WEATHER: "off",
  NOTIFY: "off",
  CLEANUP: "off",
};

const timestamp = Date.parse("2026-12-09T16:30:00Z");
Date.now = () => timestamp;
const metadata = { callId: 901, talkgroupLabel: "Alvin FD Primary", systemLabel: "Synthetic Brazoria Test" };
const transcript = "ENGINE ONE RESPOND FOR A STRUCTURE FIRE ON TEST ROAD IN ALVIN";
const outbound = [];
globalThis.fetch = async (url) => {
  const target = new URL(url);
  outbound.push(target.origin);
  assert.equal(target.origin, "https://thinline.invalid");
  assert.equal(target.pathname, "/api/public/v1/transcripts");
  return Response.json({ results: [{ ...metadata, timestamp, transcript }] });
};

const webhook = await worker.fetch(new Request("https://scribe.invalid/", {
  method: "POST",
  headers: { "X-Webhook-Secret": env.TLR_SECRET },
  body: JSON.stringify({ timestamp, message: "Test dispatch", transcription: "", metadata }),
}), env, { waitUntil() {} });
assert.equal(webhook.status, 200);
assert.match((await webhook.json()).deferred, /the poller will save it/);

async function poll() {
  const pending = [];
  await worker.scheduled({}, env, { waitUntil: (task) => pending.push(task) });
  await Promise.all(pending);
}

await poll();
await poll();
const alerts = sql.prepare("SELECT body FROM items WHERE kind = 'alert'").all();
assert.equal(alerts.length, 1);
assert.match(alerts[0].body, /STRUCTURE FIRE ON TEST ROAD/);
assert.match(alerts[0].body, /10:30 AM/);

const response = await worker.fetch(new Request("https://scribe.invalid/mcp", {
  method: "POST",
  headers: { Authorization: "Bearer test-connector" },
  body: JSON.stringify({
    jsonrpc: "2.0", id: 1, method: "tools/call",
    params: {
      name: "post_create",
      arguments: {
        text: "🔥 Structure Fire · Test Road · Alvin, Brazoria County, TX · Dec 9, 2026, 10:30 AM\n\nFire crews responded.",
        auto_post_minutes: 5,
      },
    },
  }),
}), env, {});
assert.equal(response.status, 200);
const rpc = await response.json();
assert.ok(!rpc.error && !rpc.result.isError, JSON.stringify(rpc));
const draft = JSON.parse(rpc.result.content[0].text);
assert.equal(draft.state, "draft");
assert.equal(draft.auto_post_at, null);
assert.ok(outbound.length > 0 && outbound.every(origin => origin === "https://thinline.invalid"));
sql.close();
console.log("BC draft intake passed: delayed transcript, duplicate prevention, Central time and draft-only mode.");
