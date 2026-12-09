import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { initialSchema, enqueueInitial, recoverInitialDue, advanceInitialCall, claimInitialReady, reserveInitialPublish, finishInitialCall } from "./initial-dispatch.mjs";
const sq=new DatabaseSync(":memory:");
function stmt(q,a=[]){return {q,a,bind:(...b)=>stmt(q,b),first:async()=>sq.prepare(q).get(...a)??null,all:async()=>({results:sq.prepare(q).all(...a)}),run:async()=>sq.prepare(q).run(...a)};}
const db={prepare:stmt,batch:async list=>list.map(s=>sq.prepare(s.q).run(...s.a))};
await initialSchema(db);await initialSchema(db);
const t=1800000000000, junk=s=>s==="BEEP"?"tone":null;
const alert=(callId,transcription="")=>({timestamp:t,metadata:{callId,systemRef:1,talkgroupRef:789},message:"Synthetic test dispatch",transcription});
const env={TLR_HOST:"https://scanner.invalid",TLR_API_KEY:"fake-test-key"};
const row=id=>sq.prepare("SELECT * FROM bc_initial_calls WHERE call_id=?").get(String(id));
let calls=[], answer=()=>new Response("{}",{status:404});
const fetcher=async(url,opts)=>{calls.push(url);assert.equal(opts.redirect,"manual");assert.equal(opts.headers.Authorization,"Bearer fake-test-key");return answer(url);};
const tick=now=>recoverInitialDue(db,env,junk,{now,clock:()=>now,fetcher});
assert.equal((await enqueueInitial(db,alert(1,"Synthetic readable dispatch"),junk,t)).state,"ready");
assert.equal((await enqueueInitial(db,alert(1),junk,t)).state,"duplicate");
assert.equal((await enqueueInitial(db,alert(0),junk,t)).state,"skipped");
assert.equal((await enqueueInitial(db,alert(2,"BEEP"),junk,t)).state,"pending");
await tick(t+29999);assert.equal(calls.length,0);
await Promise.all([tick(t+30000),tick(t+30000)]);
assert.equal(calls.length,1);assert.equal(row(2).attempts,1);assert.equal(row(2).state,"pending");
assert.equal(calls[0],"https://scanner.invalid/api/public/v1/transcripts/2");
await tick(t+59999);assert.equal(calls.length,1);
await tick(t+60000);assert.equal(row(2).state,"pending");assert.equal(row(2).attempts,2);
await tick(t+89999);assert.equal(calls.length,2);
await Promise.all([tick(t+90000),tick(t+90000)]);assert.equal(row(2).state,"skipped");assert.equal(row(2).attempts,3);assert.equal(row(2).payload,"{}");
await tick(t+120000);assert.equal(calls.length,3);
assert.equal((await enqueueInitial(db,alert(2,"Late transcript"),junk,t+120000)).state,"duplicate");
await enqueueInitial(db,alert(3),junk,t);
answer=()=>Response.json({callId:3,systemRef:1,talkgroupRef:789,transcript:"Synthetic recovered dispatch"});
await tick(t+30000);assert.equal(row(3).state,"ready");assert.equal(row(3).attempts,1);assert.equal(JSON.parse(row(3).payload).transcription,"Synthetic recovered dispatch");
await tick(t+60000);await tick(t+90000);assert.equal(calls.length,4);
await enqueueInitial(db,alert(4),junk,t);
answer=()=>Response.json({callId:4,systemRef:1,talkgroupRef:999,transcript:"Wrong channel"});
await tick(t+30000);assert.equal(row(4).state,"pending");assert.match(row(4).reason,/mismatch/);
answer=()=>{throw Error("synthetic network failure");};
await tick(t+60000);assert.equal(row(4).state,"pending");
await tick(t+90000);assert.equal(row(4).state,"skipped");
await enqueueInitial(db,alert(5),junk,t);
await tick(t+120000);assert.equal(row(5).state,"skipped");assert.equal(row(5).attempts,0);
await enqueueInitial(db,alert(6),junk,t);
sq.prepare("UPDATE bc_initial_calls SET state='retrieving',attempts=3,due_at=? WHERE call_id='6'").run(t+80000);
await tick(t+80000);assert.equal(row(6).state,"skipped");assert.equal(row(6).attempts,3);
assert.equal(calls.length,7);
// Readable second/third retrievals stop the remaining lookup schedule.
for (const [callId,successAt] of [[7,2],[8,3]]) {
  await enqueueInitial(db,alert(callId),junk,t);
  let attempts=0;
  answer=()=>++attempts===successAt?Response.json({callId,systemRef:1,talkgroupRef:789,transcript:"Synthetic recovered dispatch"}):new Response("{}",{status:404});
  for(const offset of [30000,60000,90000,120000]) await tick(t+offset);
  assert.equal(attempts,successAt);assert.equal(row(callId).attempts,successAt);assert.equal(row(callId).state,"ready");
}
assert.equal(calls.length,12);
// Scoped alarm never fetches another call, and stops when the injected
// completeness predicate accepts the evidence (not just readable text).
let now=t, scheduled=null;
const alarm={setAlarm:async n=>{scheduled=n;},deleteAlarm:async()=>{scheduled=null;}};
const complete=p=>p.transcription==="Synthetic complete context and address";
const advance=callId=>advanceInitialCall(db,env,junk,{callId,alarm,isComplete:complete,clock:()=>now,fetcher});
await enqueueInitial(db,alert(9,"Readable but incomplete"),junk,t,complete);
await enqueueInitial(db,alert(10),junk,t,complete);
assert.equal((await advance(9)).state,"pending");assert.equal(scheduled,t+30000);
answer=()=>Response.json({callId:9,systemRef:1,talkgroupRef:789,transcript:"Readable but incomplete"});
now=t+30000;assert.equal((await advance(9)).state,"pending");assert.equal(scheduled,t+60000);assert.equal(row(10).attempts,0);
answer=()=>Response.json({callId:9,systemRef:1,talkgroupRef:789,transcript:"Synthetic complete context and address"});
now=t+60000;assert.equal((await advance(9)).state,"ready");assert.equal(scheduled,t+120000);assert.equal(row(9).attempts,2);
now=t+90000;assert.equal((await advance(9)).state,"ready");assert.equal(row(9).attempts,2);
now=t+120000;assert.equal((await advance(9)).state,"skipped");assert.equal(row(9).payload,"{}");
assert.equal((await advance(10)).state,"skipped");assert.equal(row(10).attempts,0);
// Complete original webhook needs no alarm or fetch.
await enqueueInitial(db,alert(11,"Synthetic complete context and address"),junk,t,complete);
now=t;const before=calls.length;assert.equal((await advance(11)).state,"ready");assert.equal(scheduled,t+120000);assert.equal(calls.length,before);
// A result that returns after the deadline cannot become ready.
await enqueueInitial(db,alert(12),junk,t,complete);
now=t+119000;
answer=()=>{now=t+120001;return Response.json({callId:12,systemRef:1,talkgroupRef:789,transcript:"Synthetic complete context and address"});};
assert.equal((await advance(12)).state,"skipped");assert.equal(row(12).payload,"{}");assert.equal(scheduled,null);
// Concurrent downstream invocations can claim and reserve only once.
now=t+1000;
const claims=await Promise.all([claimInitialReady(db,11,now),claimInitialReady(db,11,now)]);
assert.equal(claims.filter(Boolean).length,1);assert.equal(claims.find(Boolean).deadline,t+120000);
assert.equal(row(11).state,"processing");
const reserves=await Promise.all([reserveInitialPublish(db,11,now),reserveInitialPublish(db,11,now)]);
assert.equal(reserves.filter(Boolean).length,1);assert.equal(row(11).payload,"{}");
assert.equal((await finishInitialCall(db,11,"published")).state,"published");
now=t+120000;assert.equal((await advance(11)).state,"published");assert.equal(scheduled,null);
assert.equal(await claimInitialReady(db,11,now),null);assert.equal(await reserveInitialPublish(db,11,now),null);
assert.equal((await enqueueInitial(db,alert(11,"Synthetic complete context and address"),junk,now,complete)).state,"duplicate");
// Expired processing cannot start publishing. An interrupted publish is
// uncertain, not retryable; a later confirmed result only updates status.
for(const callId of [13,14,15,16]){
  await enqueueInitial(db,alert(callId,"Synthetic complete context and address"),junk,t,complete);
  assert.ok(await claimInitialReady(db,callId,t+1000));
}
assert.ok(await reserveInitialPublish(db,14,t+119999));
assert.equal((await finishInitialCall(db,15,"held")).state,"held");assert.equal(row(15).payload,"{}");
assert.equal((await finishInitialCall(db,16,"skipped")).state,"skipped");assert.equal(row(16).payload,"{}");
assert.equal(await reserveInitialPublish(db,13,t+120000),null);assert.equal(row(13).state,"skipped");assert.equal(row(13).payload,"{}");
now=t+120000;assert.equal((await advance(14)).state,"uncertain");assert.equal(scheduled,null);
assert.equal(await reserveInitialPublish(db,14,now),null);
assert.equal((await finishInitialCall(db,14,"published")).state,"published");
assert.equal(await finishInitialCall(db,15,"published"),null);
assert.equal(await reserveInitialPublish(db,15,t+1000),null);
// Redirects are held without following Location or leaking provider errors.
for (const [callId, response, reason] of [
  [17, () => new Response(null, {status:302,headers:{Location:"https://other.invalid"}}), "ThinLine transcript endpoint redirected (HTTP 302)"],
  [18, () => new Response("not json"), "ThinLine transcript response was not valid JSON"],
  [19, () => { throw Error("synthetic provider detail"); }, "ThinLine transcript request failed"],
]) {
  await enqueueInitial(db,alert(callId),junk,t);
  answer=response;
  now=t+30000;
  const before=calls.length;
  assert.equal((await advance(callId)).state,"pending");
  assert.equal(row(callId).reason,reason);
  assert.equal(calls.length,before+1);
}
sq.close();
console.log("Initial Dispatch intake: exact call lookup, three-attempt limit, deduplication, lease expiry and identity tests passed");
