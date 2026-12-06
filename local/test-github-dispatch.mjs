import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { dispatchGitHub } from "./github-dispatch.mjs";

function fixture() {
  const sql = new DatabaseSync(":memory:");
  let dbCalls = 0;
  function stmt(q, args = []) {
    return { bind: (...a) => stmt(q, a),
      async run() { dbCalls++; return sql.prepare(q).run(...args); },
      async all() { dbCalls++; return { results: sql.prepare(q).all(...args) }; } };
  }
  const token = "test-token-not-real-" + "x".repeat(32);
  const env = { DB: { prepare: stmt }, BC_GITHUB_DISPATCH_ENABLED: "on", BC_GITHUB_DISPATCH_TOKEN: token };
  const scheduledTime = Date.parse("2026-12-06T17:47:00Z");
  const event = { cron: "* * * * *", scheduledTime };
  const calls = [];
  const fetcher = async request => { calls.push(request); return new Response(null, {status: 204}); };
  const run = (e = event, v = env, options = {}) => dispatchGitHub(e, v, {now: e.scheduledTime, fetcher, ...options});
  return {sql, env, token, event, calls, run, dbCalls: () => dbCalls};
}
test("disabled, unconfigured, wrong minute, stale and future events never touch storage or network", async () => {
  const f = fixture();
  for (const env of [{...f.env, BC_GITHUB_DISPATCH_ENABLED:"off"}, {...f.env, BC_GITHUB_DISPATCH_TOKEN:""}, {...f.env, DB:null}]) {
    assert.equal((await f.run(f.event, env)).attempted, false);
  }
  assert.equal((await f.run({...f.event, scheduledTime:f.event.scheduledTime+60_000})).attempted,false);
  assert.equal((await f.run({...f.event, cron:"*/5 * * * *"})).attempted,false);
  assert.equal((await f.run(f.event,f.env,{now:f.event.scheduledTime+120_000})).attempted,false);
  assert.equal((await f.run(f.event,f.env,{now:f.event.scheduledTime-1})).attempted,false);
  assert.equal(f.dbCalls(),0); assert.equal(f.calls.length,0);
  f.sql.close();
});
test("atomic slot claim prevents simultaneous, duplicate and older dispatches; next slot allowed", async () => {
  const f = fixture();
  const results = await Promise.all([f.run(),f.run(),f.run()]);
  assert.equal(results.filter(r=>r.attempted).length,1);
  assert.equal(f.calls.length,1);
  const request = f.calls[0];
  assert.equal(request.url,"https://api.github.com/repos/fireexplorer29-creator/bc-scribe/actions/workflows/tlr-scribe.yml/dispatches");
  assert.equal(request.method,"POST"); assert.equal(request.redirect,"manual");
  assert.equal(request.headers.get("Authorization"),"Bearer "+f.token);
  assert.deepEqual(await request.json(),{ref:"main",inputs:{trigger_source:"cloudflare"}});
  assert.equal((await f.run({...f.event,scheduledTime:f.event.scheduledTime+300_000})).status,204);
  assert.equal((await f.run()).attempted,false);
  assert.equal(f.calls.length,2);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM bc_github_dispatch").get().n,1);
  f.sql.close();
});
test("observed Cloudflare scheduled seconds and millisecond offsets share one eligible slot", async () => {
  const f = fixture();
  // Observability exported scheduledTime as epoch seconds; the runtime API
  // exposes milliseconds. Observed 19:02:33Z on 2026-12-06.
  const at = 1796583753 * 1000;
  const event = ms => ({ cron: "* * * * *", scheduledTime: ms });
  const minute = Math.floor(at / 60_000) * 60_000;
  assert.equal(new Date(at).toISOString(), "2026-12-06T19:02:33.000Z");
  for (const ms of [minute - 1, minute + 60_000, minute + 60_001]) {
    assert.deepEqual(await f.run(event(ms)), {attempted:false,status:"outside slot"});
  }
  assert.equal(f.dbCalls(),0);
  assert.deepEqual(await f.run(event(at), {...f.env, BC_GITHUB_DISPATCH_TOKEN:""}), {attempted:false,status:"not configured"});
  assert.deepEqual(await f.run(event(at), f.env, {now:at+120_000}), {attempted:false,status:"stale or future schedule"});
  assert.deepEqual(await f.run(event(at), f.env, {now:at-1}), {attempted:false,status:"stale or future schedule"});
  assert.equal(f.dbCalls(),0);
  assert.equal((await f.run(event(at), f.env, {now:at+200})).status,204);
  for (const ms of [minute, at+1, minute+59_999]) {
    assert.deepEqual(await f.run(event(ms)), {attempted:false,status:"already claimed"});
  }
  assert.equal(f.calls.length,1);
  assert.equal((await f.run(event(minute+300_000+59_999))).status,204);
  assert.equal(f.calls.length,2);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM bc_github_dispatch").get().n,1);
  f.sql.close();
});
test("HTTP and ambiguous network failures do not retry same slot; D1 failure sends nothing", async () => {
  const f = fixture();
  assert.equal((await f.run(f.event,f.env,{fetcher:async()=>new Response(null,{status:403})})).status,403);
  assert.equal((await f.run()).attempted,false);
  const next = {...f.event,scheduledTime:f.event.scheduledTime+300_000};
  assert.equal((await f.run(next,f.env,{fetcher:async()=>{throw Error("secret must not leak");}})).status,"network error (fetch: Error; not retried)");
  assert.equal((await f.run(next)).attempted,false);
  await assert.rejects(f.run({...next,scheduledTime:next.scheduledTime+300_000},{...f.env,DB:{prepare(){throw Error("D1 unavailable");}}}));
  assert.equal(f.calls.length,0);
  f.sql.close();
});
test("workflow keeps manual and automatic gates, concurrency, and budget wiring", () => {
  const y = readFileSync(new URL("../.github/workflows/tlr-scribe.yml",import.meta.url),"utf8");
  assert.match(y,/default: manual/);
  assert.ok(y.includes("vars.AI_PROCESSING_ENABLED == 'true'"));
  assert.ok(y.includes("vars.AI_SCHEDULED_ENABLED == 'true'"));
  assert.ok(y.includes("github.event_name == 'workflow_dispatch' && inputs.trigger_source == 'manual'"));
  assert.ok(y.includes("github.event_name == 'schedule' && (vars.AI_SCHEDULE_SOURCE == '' || vars.AI_SCHEDULE_SOURCE == 'github')"));
  assert.ok(y.includes("github.event_name == 'workflow_dispatch' && inputs.trigger_source == 'cloudflare' && vars.AI_SCHEDULE_SOURCE == 'cloudflare'"));
  assert.match(y,/cancel-in-progress: false/);
  assert.ok(y.includes("AI_BUDGET_SECRET:"));
  assert.ok(y.includes("run: python local/openai_runner.py"));
});

test("default fetch preserves the native global receiver", async () => {
  const f = fixture();
  const original = globalThis.fetch;
  let count = 0;
  try {
    globalThis.fetch = async function(request) {
      if (this !== globalThis) throw new TypeError("Illegal invocation");
      count++;
      assert.ok(request instanceof Request);
      assert.equal(request.headers.get("Authorization"), "Bearer " + f.token);
      assert.equal(request.signal.aborted, false);
      return new Response(null, {status: 204});
    };
    assert.deepEqual(await dispatchGitHub(f.event, f.env, {now:f.event.scheduledTime}), {attempted:true,status:204});
    assert.equal(count,1);
  } finally {
    globalThis.fetch = original;
    f.sql.close();
  }
});
test("diagnostics use fixed labels, never exception contents, and do not retry", async () => {
  const f = fixture();
  try {
    const errors = [
      [new TypeError("Illegal invocation " + f.token), "illegal invocation"],
      [new TypeError(f.token), "TypeError"],
      [new DOMException(f.token, "TimeoutError"), "TimeoutError"],
      [new DOMException(f.token, "AbortError"), "AbortError"],
      [Object.assign(new Error(f.token), {name:f.token}), "other"]
    ];
    for (const [i, [error, kind]] of errors.entries()) {
      const event = {...f.event, scheduledTime:f.event.scheduledTime+i*300_000};
      const result = await f.run(event,f.env,{fetcher:async()=>{throw error;}});
      assert.deepEqual(result,{attempted:true,status:"network error (fetch: "+kind+"; not retried)"});
      assert.ok(!JSON.stringify(result).includes(f.token));
      assert.equal((await f.run(event)).attempted,false);
    }
  } finally { f.sql.close(); }
});
test("HTTP status survives response cleanup failure", async () => {
  const f = fixture();
  try {
    assert.deepEqual(await f.run(f.event,f.env,{fetcher:async()=>({status:403,body:{cancel(){throw Error(f.token);}}})}),{attempted:true,status:403});
    assert.equal((await f.run()).attempted,false);
  } finally { f.sql.close(); }
});

test("malformed token fails before storage or network without exposing contents", async () => {
  const f = fixture();
  try {
    for (const token of ["Bearer "+f.token, '"'+f.token+'"', f.token+"\\nextra", f.token+"é", f.token+"\nextra"]) {
      assert.deepEqual(await f.run(f.event,{...f.env,BC_GITHUB_DISPATCH_TOKEN:token}),{attempted:false,status:"invalid token format"});
    }
    assert.equal(f.dbCalls(),0);
    assert.equal(f.calls.length,0);
    assert.equal((await f.run(f.event,{...f.env,BC_GITHUB_DISPATCH_TOKEN:"  "+f.token+"\n"})).status,204);
  } finally { f.sql.close(); }
});
test("redirect is reported without following it", async () => {
  const f = fixture();
  try {
    let calls = 0;
    const result = await f.run(f.event,f.env,{fetcher:async request=>{
      calls++;
      assert.equal(request.redirect,"manual");
      return new Response(null,{status:307,headers:{Location:"https://example.invalid/"}});
    }});
    assert.deepEqual(result,{attempted:true,status:307});
    assert.equal(calls,1);
    assert.equal((await f.run()).attempted,false);
  } finally { f.sql.close(); }
});
test("request construction errors are distinguished from transport", async () => {
  const f = fixture();
  const original = globalThis.Request;
  try {
    globalThis.Request = class { constructor() { throw new TypeError("Invalid header "+f.token); } };
    assert.deepEqual(await f.run(),{attempted:true,status:"network error (request construction: invalid header or encoding; not retried)"});
    assert.equal(f.calls.length,0);
  } finally { globalThis.Request=original; f.sql.close(); }
});
test("specific transport categories remain fixed and redacted", async () => {
  const f = fixture();
  try {
    const cases = [
      ["Too many subrequests.","subrequest limit"],
      ["Cannot perform I/O on behalf of a different request","request context"],
      ["Network connection lost.","connection"],
      ["fetch failed","network transport"],
      ["DNS resolution failed","DNS"],
      ["TLS certificate invalid","TLS"],
      ["Internal error","internal runtime error"],
      ["Unexpected private text","TypeError"]
    ];
    for (const [i,[message,label]] of cases.entries()) {
      const event = {...f.event,scheduledTime:f.event.scheduledTime+i*300_000};
      const result = await f.run(event,f.env,{fetcher:async()=>{throw new TypeError(message+" "+f.token);}});
      assert.deepEqual(result,{attempted:true,status:"network error (fetch: "+label+"; not retried)"});
      assert.ok(!JSON.stringify(result).includes(f.token));
      assert.equal((await f.run(event)).attempted,false);
    }
  } finally { f.sql.close(); }
});
