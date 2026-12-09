import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { InitialDispatchCall, makeInitialDispatchObject } from "./initial-dispatch-object.mjs";
import { finishInitialCall } from "./initial-dispatch.mjs";
const sq=new DatabaseSync(":memory:");
function stmt(q,a=[]){return {q,a,bind:(...b)=>stmt(q,b),first:async()=>sq.prepare(q).get(...a)??null,all:async()=>({results:sq.prepare(q).all(...a)}),run:async()=>sq.prepare(q).run(...a)};}
const DB={prepare:stmt,batch:async list=>list.map(s=>sq.prepare(s.q).run(...s.a))};
const t=1800000000000;let now=t,lookups=[],ready=[];
const env={DB,BC_PROCESSING_MODE:"initial",TLR_HOST:"https://scanner.invalid",TLR_API_KEY:"test-key"};
const storage=()=>{const values=new Map();return {at:null,get:async k=>values.get(k),put:async(k,v)=>{if(typeof k==="object"){for(const [a,b] of Object.entries(k))values.set(a,b);}else values.set(k,v);},async setAlarm(n){this.at=n;},async deleteAlarm(){this.at=null;}};};
const complete=p=>p.transcription==="Synthetic complete context and address";
let answer=()=>new Response("{}",{status:404});
const Klass=makeInitialDispatchObject({isComplete:complete,junkReason:()=>"",clock:()=>now,fetcher:async url=>{lookups.push(url);return answer();},onReady:async({db,claim})=>{ready.push(claim.call_id);await finishInitialCall(db,claim.call_id,"held");}});
const state=()=>({storage:storage()});
const req=(callId,transcription="",received=t)=>new Request("https://initial-dispatch.invalid/intake",{method:"POST",body:JSON.stringify({received_at:received,alert:{timestamp:t,transcription,metadata:{callId:String(callId),systemRef:"1",talkgroupRef:"789"}}})});
const row=id=>sq.prepare("SELECT * FROM bc_initial_calls WHERE call_id=?").get(String(id));
const disabled=new InitialDispatchCall(state(),env);
assert.equal((await disabled.fetch(req(1))).status,503);
const s1=state(),a=new Klass(s1,env);
assert.equal((await a.fetch(req(1,"Synthetic complete context and address"))).status,200);
assert.deepEqual(ready,["1"]);assert.equal(s1.storage.at,null);assert.equal(row(1).payload,"{}");
assert.equal((await a.fetch(req(1))).status,200);assert.deepEqual(ready,["1"]);
assert.equal((await a.fetch(req(2))).status,409);
const s2=state();let b=new Klass(s2,env);
await b.fetch(req(2));assert.equal(s2.storage.at,t+30000);
// Simulate eviction/restart: same durable storage and D1, fresh instance.
b=new Klass(s2,env);now=t+30000;await b.alarm();assert.equal(s2.storage.at,t+60000);
now=t+60000;answer=()=>Response.json({callId:2,systemRef:1,talkgroupRef:789,transcript:"Synthetic complete context and address"});
await Promise.all([b.alarm(),b.fetch(req(2))]);assert.deepEqual(ready,["1","2"]);assert.equal(s2.storage.at,null);assert.equal(row(2).attempts,2);
now=t+90000;await b.alarm();assert.equal(lookups.length,2);
now=t;const s3=state(),c=new Klass(s3,env);answer=()=>new Response("{}",{status:404});await c.fetch(req(3));
for(const offset of [30000,60000,90000]){now=t+offset;await c.alarm();}
assert.equal(row(3).state,"skipped");assert.equal(row(3).attempts,3);assert.equal(row(3).payload,"{}");assert.equal(s3.storage.at,null);
now=t;const s4=state(),e=new Klass(s4,env);await e.fetch(req(4));env.BC_PROCESSING_MODE="legacy";now=t+30000;await e.alarm();assert.equal(row(4).state,"skipped");assert.equal(row(4).payload,"{}");assert.equal(s4.storage.at,null);
env.BC_PROCESSING_MODE="initial";now=t+120000;const f=new Klass(state(),env);await f.fetch(req(5));assert.equal(row(5),undefined);assert.equal(lookups.length,5);
// Interrupted insert: identity and receipt already exist, but D1 does not.
now=t+10000;const s6=state();await s6.storage.put({call_id:"6",received_at:t});
const g=new Klass(s6,env);await g.fetch(req(6,"",now));
assert.equal(row(6).received_at,t);assert.equal(s6.storage.at,t+30000);
now=t+120000;await g.alarm();assert.equal(row(6).state,"skipped");assert.equal(row(6).payload,"{}");
sq.close();console.log("Initial Dispatch Durable Object lifecycle tests passed");
