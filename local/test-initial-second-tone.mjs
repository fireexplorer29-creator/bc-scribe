import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { initialSchema,enqueueInitial,claimInitialReady } from "./initial-dispatch.mjs";
import { secondToneSchema,publishSecondTone } from "./initial-second-tone.mjs";
import { initialReferences as refs } from "./generated/initial-references.mjs";
const start=Date.UTC(2026,11,6,18);
async function fixture(){
 const sq=new DatabaseSync(":memory:");
 function stmt(q,a=[]){return {q,a,bind:(...b)=>stmt(q,b),first:async()=>sq.prepare(q).get(...a)??null,run:async()=>sq.prepare(q).run(...a)};}
 const db={prepare:stmt,batch:async list=>{sq.exec("BEGIN");try{const r=list.map(s=>sq.prepare(s.q).run(...s.a));sq.exec("COMMIT");return r;}catch(e){sq.exec("ROLLBACK");throw e;}}};
 await initialSchema(db);await secondToneSchema(db);
 let now=start+60000,requests=0,seq=200;
 const env={BC_PROCESSING_MODE:"initial",AUTO_POST:"on",CATEGORY_VEHICLE_FIRE:"auto",COVERAGE_COUNTIES:"Brazoria County, TX",AUTO_POST_COUNTIES:"Brazoria County, TX",FB_PAGE_COUNTIES:"Brazoria County, TX",FB_PAGE_ID:"123456",FB_PAGE_TOKEN:"synthetic-token"};
 function original(call="100",received=start,tg="789"){
 sq.prepare("INSERT INTO bc_initial_calls(call_id,system_ref,talkgroup_ref,received_at,due_at,state,payload) VALUES(?,'1',?,?,?,'published','{}')").run(call,tg,received,received);
 sq.prepare("INSERT INTO bc_initial_publications(call_id,incident_key,page_id,reserved_at,state,fb_id,confirmed_at,text,image) VALUES(?,?,'123456',?,'published',?,?,'🔥 Possible Vehicle Fire · 1000 block of Example Road · Brazoria County, TX · Dec 6, 2026, 12:00 PM','{}')").run(call,call,received+1000,"123456_"+call,received+1000);
 }
 async function input(transcription="second tone",tg="789"){
 const callId=String(++seq);
 await enqueueInitial(db,{timestamp:now,transcription,metadata:{callId,systemRef:"1",talkgroupRef:tg}},()=>null,now);
 const claim=await claimInitialReady(db,callId,now);
 return {db,claim,refs,loadSettings:async()=>({...env}),clock:()=>now,fetcher:async(url,opts)=>{requests++;assert.equal(url,"https://graph.facebook.com/v25.0/123456_100/comments");assert.equal(opts.method,"POST");assert.equal(opts.body.get("message"),"**second tone**");assert.equal(opts.redirect,"manual");return Response.json({id:"100_999"});}};
 }
 return {sq,db,env,original,input,count:()=>requests,setNow:v=>{now=v;}};
}
{
 const f=await fixture();f.original();const a=await f.input();assert.equal((await publishSecondTone(a)).state,"published");assert.equal(f.count(),1);assert.equal((await publishSecondTone(a)).state,"held");assert.equal((await publishSecondTone(await f.input())).state,"held");assert.equal(f.count(),1);assert.equal(f.sq.prepare("SELECT COUNT(*) n FROM bc_initial_publications").get().n,1);
}
for(const kind of ["missing","wrong channel","ambiguous","intervening","expired","extra context","off","category off","timeout","settings flip","late"]){
 const f=await fixture();if(kind!=="missing")f.original();
 if(kind==="ambiguous")f.original("101",start-1000);
 if(kind==="intervening")await f.input("vehicle fire at 123 Example Road");
 if(kind==="expired")f.setNow(start+660000);
 const a=await f.input(kind==="extra context"?"second tone for another incident":"second tone",kind==="wrong channel"?"1512":"789");
 if(kind==="off")a.loadSettings=async()=>({...f.env,AUTO_POST:"off"});
 if(kind==="category off")a.loadSettings=async()=>({...f.env,CATEGORY_VEHICLE_FIRE:"post"});
 if(kind==="settings flip"){let n=0;a.loadSettings=async()=>({...f.env,AUTO_POST:++n===1?"on":"off"});}
 if(kind==="late")f.setNow(a.claim.deadline);
 if(kind==="timeout"){let n=0;a.fetcher=async()=>{n++;throw Error("timeout");};assert.equal((await publishSecondTone(a)).state,"uncertain");assert.equal((await publishSecondTone(a)).state,"held");assert.equal(n,1);}
 else {assert.equal((await publishSecondTone(a)).state,"held",kind);assert.equal(f.count(),0,kind);}
}
console.log("Initial Dispatch second-tone matching and one-comment tests passed");
