import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { initialSchema,enqueueInitial,claimInitialReady } from "./initial-dispatch.mjs";
import { publishInitialPhoto } from "./initial-publish.mjs";
import { initialReferences as refs } from "./generated/initial-references.mjs";
const sq=new DatabaseSync(":memory:");
function stmt(q,a=[]){return {q,a,bind:(...b)=>stmt(q,b),first:async()=>sq.prepare(q).get(...a)??null,run:async()=>sq.prepare(q).run(...a)};}
const db={prepare:stmt,batch:async list=>{sq.exec("BEGIN");try{const r=list.map(s=>sq.prepare(s.q).run(...s.a));sq.exec("COMMIT");return r;}catch(e){sq.exec("ROLLBACK");throw e;}}};
await initialSchema(db);
assert.equal(sq.prepare("SELECT name FROM sqlite_master WHERE name='posts'").get(),undefined);
let now=Date.UTC(2026,11,6,18),seq=100,requests=0;
const env={BC_PROCESSING_MODE:"initial",AUTO_POST:"on",CATEGORY_VEHICLE_FIRE:"auto",COVERAGE_COUNTIES:"Brazoria County, TX",AUTO_POST_COUNTIES:"Brazoria County, TX",FB_PAGE_COUNTIES:"Brazoria County, TX",FB_PAGE_ID:"123456",FB_PAGE_TOKEN:"synthetic-token",AUTO_POST_MAX_PER_HOUR:"6",AUTO_POST_MAX_PER_DAY:"30"};
const png=new Uint8Array(45);png.set([137,80,78,71,13,10,26,10]);const view=new DataView(png.buffer);view.setUint32(8,13);view.setUint32(12,0x49484452);view.setUint32(16,1080);view.setUint32(20,1080);view.setUint32(37,0x49454e44);
async function input(road="Example Road"){
 const callId=String(++seq),location="1456 "+road;
 await enqueueInitial(db,{timestamp:now,transcription:"Alvin fire respond to a vehicle fire at "+location,metadata:{callId,systemRef:"1",talkgroupRef:"789"}},()=>null,now);
 const claim=await claimInitialReady(db,callId,now);
 return {db,claim,refs,candidate:{status:"candidate",category:"vehicle_fire",location,evidence:"vehicle fire"},map:{state:"map_ready",category:"vehicle_fire",place:"Brazoria County, TX",publicLocation:"1000 block of "+road,image:{mode:"road",l1:"POSSIBLE VEHICLE FIRE",l2:road,l3:"Brazoria Co, TX",lat:"29.42",lon:"-95.24"},png},loadSettings:async()=>({...env}),clock:()=>now,fetcher};
}
let response=()=>Response.json({id:"98765",post_id:"123456_98765"});
async function fetcher(url,opts){
 requests++;assert.equal(url,"https://graph.facebook.com/v25.0/123456/photos");assert.equal(opts.method,"POST");assert.equal(opts.redirect,"manual");assert.equal(opts.headers.Authorization,"Bearer synthetic-token");assert.equal(opts.body.get("source").type,"image/png");assert.equal(opts.body.get("published"),"true");assert.ok(opts.body.get("message").includes("1000 block of "));assert.ok(!opts.body.get("message").includes("1456"));return response();
}
const a=await input(),b=await input();
const result=await Promise.all([publishInitialPhoto(a),publishInitialPhoto(b)]);
assert.deepEqual(result.map(x=>x.state).sort(),["held","published"]);assert.equal(requests,1);
assert.equal((await publishInitialPhoto(a)).state,"held");assert.equal(requests,1);
assert.equal(sq.prepare("SELECT COUNT(*) n FROM bc_initial_publications WHERE state='published'").get().n,1);
assert.equal(sq.prepare("SELECT COUNT(*) n FROM bc_initial_calls WHERE state='published' AND payload='{}'").get().n,1);
const off=await input("Second Road");off.loadSettings=async()=>({...env,AUTO_POST:"off"});assert.equal((await publishInitialPhoto(off)).state,"held");assert.equal(requests,1);
const flip=await input("Third Road");let reads=0;flip.loadSettings=async()=>({...env,AUTO_POST:++reads===1?"on":"off"});assert.equal((await publishInitialPhoto(flip)).state,"held");assert.equal(requests,1);assert.equal(sq.prepare("SELECT state FROM bc_initial_publications WHERE call_id=?").get(flip.claim.call_id).state,"cancelled");
const cap=await input("Fourth Road");sq.prepare("INSERT INTO posts (state,text,created_at,updated_at,published_by,published_at) VALUES ('published','Synthetic',?,?,'worker',?)").run(now,now,now);cap.loadSettings=async()=>({...env,AUTO_POST_MAX_PER_HOUR:"2"});assert.equal((await publishInitialPhoto(cap)).state,"held");assert.equal(requests,1);
const daily=await input("Fifth Road");daily.loadSettings=async()=>({...env,AUTO_POST_MAX_PER_DAY:"2"});assert.equal((await publishInitialPhoto(daily)).state,"held");assert.equal(requests,1);
const fail=await input("Sixth Road");response=()=>{throw Error("synthetic timeout")};assert.equal((await publishInitialPhoto(fail)).state,"uncertain");assert.equal(requests,2);assert.equal((await publishInitialPhoto(fail)).state,"held");assert.equal(requests,2);
const dup=await input("Sixth Road");assert.equal((await publishInitialPhoto(dup)).state,"held");assert.equal(requests,2);
const noPost=await input("Seventh Road");response=()=>Response.json({id:"123"});assert.equal((await publishInitialPhoto(noPost)).state,"uncertain");assert.equal(requests,3);
const late=await input("Eighth Road");late.loadSettings=async()=>{now=late.claim.deadline;return {...env};};assert.equal((await publishInitialPhoto(late)).state,"held");assert.equal(requests,3);
assert.ok(!JSON.stringify(sq.prepare("SELECT * FROM bc_initial_publications").all()).includes("synthetic-token"));
console.log("Initial Dispatch atomic limits, duplicate guard and single photo upload tests passed");
