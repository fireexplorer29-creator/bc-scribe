import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const code = readFileSync(new URL("./generated/worker.mjs", import.meta.url), "utf8");
const start = code.indexOf('    if (!junk && r.callId != null && String(env.BC_RECOVER_TRANSCRIPTS');
const end = code.indexOf(code.includes('    let kw = null;', start) ? '    let kw = null;' : '    if (junk && !pending) continue;', start);
assert.ok(start >= 0 && end > start);
const recover = new Function("env", "r", "junk", "store", "refsText", "return (async () => { for (const unused of [0]) {" + code.slice(start,end) + "} })()");
const sql = new DatabaseSync(":memory:");
sql.exec("CREATE TABLE items(id INTEGER PRIMARY KEY, kind TEXT, status TEXT, call_id TEXT, body TEXT)");
const marker = '📻 "(tones were sent, but the transcript was unreadable: empty)"';
const body = 'Dispatch [1/1556]\n' + marker + '\nTime';
const insert = sql.prepare("INSERT INTO items VALUES (?, 'alert', ?, ?, ?)");
insert.run(1,"new","100",body);
insert.run(2,"done","101",body);
insert.run(3,"claimed","102",body);
insert.run(4,"new","103",'Dispatch [1/1556]\n📻 "Already readable"\nTime');
const db = {prepare(q){return {bind(...args){return {first:async()=>sql.prepare(q).get(...args),run:async()=>sql.prepare(q).run(...args)}}}}};
const get = id => sql.prepare("SELECT body FROM items WHERE id=?").get(id).body;
const call = (id, tg=1556, enabled="on", junk="") => recover({BC_RECOVER_TRANSCRIPTS:enabled},{callId:id,systemRef:1,talkgroupRef:tg,transcript:"Test dispatch for a vehicle crash"},junk,async()=>db,(s,t)=>"["+s+"/"+t+"]");
await call(100,1556,"off"); assert.equal(get(1),body);
await call(100,1556,"on","empty"); assert.equal(get(1),body);
await call(100,999); assert.equal(get(1),body);
await call(101); assert.equal(get(2),body);
await call(102); assert.equal(get(3),body);
await call(103); assert.match(get(4),/Already readable/);
await call(100); assert.equal(get(1),'Dispatch [1/1556]\n📻 "Test dispatch for a vehicle crash"\nTime');
await call(100); assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM items").get().n,4);
assert.ok(code.includes('if (noTextYet && callId != null && canWaitForTranscript(env))') ||
  (code.includes('const hasText = String(alert.transcription') &&
    code.indexOf('const hasText = String(alert.transcription') < code.indexOf('const webhookJunk = junkReason(alert.transcription)')));
console.log("Transcript recovery regression checks passed");
