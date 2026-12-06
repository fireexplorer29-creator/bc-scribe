import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { initialSchema,enqueueInitial,claimInitialReady,finishInitialCall } from "./initial-dispatch.mjs";
import { makeInitialPipeline } from "./initial-pipeline.mjs";
import { initialReferences as refs } from "./generated/initial-references.mjs";
const sq=new DatabaseSync(":memory:");
function stmt(q,a=[]){return {q,a,bind:(...b)=>stmt(q,b),first:async()=>sq.prepare(q).get(...a)??null,run:async()=>sq.prepare(q).run(...a)};}
const db={prepare:stmt,batch:async list=>list.map(s=>sq.prepare(s.q).run(...s.a))};
await initialSchema(db);
let now=Date.UTC(2026,11,6,18),seq=100,trace=[],reviews=[],formatStatus="candidate",mapState="map_ready",expireDuring=false;
const env={BC_PROCESSING_MODE:"initial",AUTO_POST:"on",CATEGORY_VEHICLE_FIRE:"auto",COVERAGE_COUNTIES:"Brazoria County, TX",AUTO_POST_COUNTIES:"Brazoria County, TX",FB_PAGE_COUNTIES:"Brazoria County, TX"};
const png=new Uint8Array(45);png.set([137,80,78,71,13,10,26,10]);const view=new DataView(png.buffer);view.setUint32(8,13);view.setUint32(12,0x49484452);view.setUint32(16,1080);view.setUint32(20,1080);view.setUint32(37,0x49454e44);
const pipeline=makeInitialPipeline({refs,loadSettings:async()=>({...env}),saveReview:async r=>{trace.push("review");reviews.push(r);},format:async({claim})=>{trace.push("format");if(expireDuring)now=claim.deadline;return {status:formatStatus,category:"vehicle_fire",location:"1456 Example Road",evidence:"vehicle fire"};},makeMap:async()=>{trace.push("map");return {state:mapState,category:"vehicle_fire",place:"Brazoria County, TX",publicLocation:"1000 block of Example Road",image:{mode:"road",l1:"POSSIBLE VEHICLE FIRE",l2:"Example Road",l3:"Brazoria Co, TX",lat:"29.42",lon:"-95.24"},png};},photo:async({claim})=>{trace.push("photo");await finishInitialCall(db,claim.call_id,"held");return {state:"mock_photo"};},second:async({claim})=>{trace.push("second");await finishInitialCall(db,claim.call_id,"held");return {state:"mock_second"};}});
const dispatch="Alvin fire respond to a vehicle fire at 1456 Example Road";
const payload=transcription=>({timestamp:now,transcription,metadata:{callId:String(++seq),systemRef:"1",talkgroupRef:"789"}});
assert.equal(pipeline.isComplete(payload("")),false);
assert.equal(pipeline.isComplete(payload("respond to a vehicle fire")),false);
assert.equal(pipeline.isComplete(payload("pager test")),true);
assert.equal(pipeline.isComplete(payload("second tone")),true);
assert.equal(pipeline.isComplete(payload(dispatch)),true);
async function run(text=dispatch){
 trace=[];const a=payload(text);await enqueueInitial(db,a,()=>null,now,pipeline.isComplete);
 const claim=await claimInitialReady(db,a.metadata.callId,now);assert.ok(claim);
 const result=await pipeline.onReady({db,env,claim,clock:()=>now});
 const row=sq.prepare("SELECT state,payload FROM bc_initial_calls WHERE call_id=?").get(claim.call_id);
 assert.equal(row.payload,"{}");return result.state;
}
assert.equal(await run(),"mock_photo");assert.deepEqual(trace,["format","map","photo"]);
assert.equal(await run("second tone"),"mock_second");assert.deepEqual(trace,["second"]);
assert.equal(await run("pager test"),"skipped");assert.deepEqual(trace,[]);
assert.equal(await run(dispatch+" overdose"),"held");assert.deepEqual(trace,["review"]);
assert.equal(await run("Respond to a vehicle crash at 1456 Example Road"),"held");assert.deepEqual(trace,["review"]);
env.CATEGORY_VEHICLE_FIRE="skip";assert.equal(await run(),"skipped");assert.deepEqual(trace,[]);
env.CATEGORY_VEHICLE_FIRE="auto";env.AUTO_POST="off";assert.equal(await run(),"held");assert.deepEqual(trace,["format","map","review"]);
assert.ok(reviews.at(-1).post.text.includes("1000 block of Example Road"));assert.ok(!JSON.stringify(reviews.at(-1).post).includes("1456"));
env.AUTO_POST="on";formatStatus="held";assert.equal(await run(),"held");assert.deepEqual(trace,["format","review"]);
formatStatus="candidate";mapState="hold";assert.equal(await run(),"held");assert.deepEqual(trace,["format","map","review"]);
mapState="map_ready";expireDuring=true;assert.equal(await run(),"expired");assert.deepEqual(trace,["format"]);
console.log("Initial Dispatch isolated pipeline routing tests passed");
