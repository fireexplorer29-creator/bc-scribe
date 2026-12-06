import assert from "node:assert/strict";
import { prepareInitialMap } from "./initial-map.mjs";
import { initialReferences as refs } from "./generated/initial-references.mjs";
let now=1800000000000,geoCalls=[],mapCalls=[],late=false;
const payload={transcription:"Alvin fire respond to a vehicle fire at 123 Example Road.",metadata:{systemRef:"1",talkgroupRef:"789"}};
const candidate={status:"candidate",category:"vehicle_fire",location:"123 Example Road",evidence:"vehicle fire"};
const match={matchedAddress:"100 EXAMPLE RD, ALVIN, TX, 77511",addressComponents:{state:"TX"},geographies:{Counties:[{GEOID:"48039"}]},coordinates:{x:-95.24,y:29.42}};
let matches=[match],badMap=false;
const fetcher=async(u,opts)=>{geoCalls.push(String(u));assert.equal(opts.redirect,"error");return Response.json({result:{addressMatches:matches}});};
// Minimal PNG-shaped synthetic fixture. No real map or external request.
const png=new Uint8Array(45);png.set([137,80,78,71,13,10,26,10]);const view=new DataView(png.buffer);view.setUint32(8,13);view.setUint32(12,0x49484452);view.setUint32(16,1080);view.setUint32(20,1080);view.setUint32(37,0x49454e44);
const env={COVERAGE_COUNTIES:"Brazoria County, TX",IMAGE_BASE:"https://image.example/map.png",IMAGE_KEY:"test-key",IMAGE_WORKER:{async fetch(req){mapCalls.push(req.url);if(late)now+=120000;return new Response(badMap?"not a png":png,{headers:{"Content-Type":"image/png"}});}}};
const run=(p=payload,c=candidate,e=env,deadline=now+120000)=>prepareInitialMap({payload:p,refs,candidate:c,env:e,deadline,clock:()=>now,fetcher});
const good=await run();assert.equal(good.state,"map_ready");assert.equal(good.publicLocation,"100 block of Example Road");assert.equal(good.image.mode,"block");assert.equal(good.image.l1,"POSSIBLE VEHICLE FIRE");assert.equal(good.png.length,45);
assert.equal(new URL(geoCalls[0]).searchParams.get("address"),"100 Example Road, Brazoria County, TX");
const u=new URL(mapCalls[0]);assert.equal(u.searchParams.get("mode"),"block");assert.equal(u.searchParams.get("q"),null);assert.equal(u.searchParams.get("map"),null);assert.equal(u.searchParams.get("shape"),"square");assert.match(u.searchParams.get("sig"),/^[a-f0-9]{40}$/);
assert.ok(!JSON.stringify(good).includes("123 Example Road"));
assert.equal((await run(payload,candidate,{...env,IMAGE_MAP:"none"})).state,"hold");
assert.equal((await run(payload,candidate,{...env,IMAGE_WORKER:null})).state,"hold");
assert.equal((await run(payload,candidate,env,now)).state,"hold");
assert.equal(geoCalls.length,1);
matches=[];assert.equal((await run()).state,"hold");
matches=[match,match];assert.equal((await run()).state,"hold");
matches=[{...match,geographies:{Counties:[{GEOID:"48201"}]}}];assert.equal((await run()).state,"hold");
matches=[{...match,matchedAddress:"100 OTHER RD, ALVIN, TX"}];assert.equal((await run()).state,"hold");
matches=[{...match,matchedAddress:"123 EXAMPLE RD, ALVIN, TX"}];assert.equal((await run()).state,"hold");
matches=[{...match,coordinates:{x:"-95.24",y:29.42}}];assert.equal((await run()).state,"hold");
assert.equal(mapCalls.length,1);
const cross={...payload,transcription:"Vehicle fire at Highway 6 and FM 35"};
assert.equal((await run(cross,{...candidate,location:"Highway 6 and FM 35",evidence:"Vehicle fire"})).state,"hold");
matches=[match];badMap=true;assert.equal((await run()).state,"hold");badMap=false;late=true;assert.equal((await run()).state,"hold");
assert.equal(mapCalls.length,3);
late=false;
// Owner-requested magnitude-based block privacy, including exact boundaries.
// Neither the public location nor the image uses the original house number
// as a standalone address. The lookup uses only the rounded block start.
for(const [house,block,mode] of [[27,20,"block"],[99,90,"block"],[100,100,"block"],[987,900,"block"],[1000,1000,"road"],[1456,1000,"road"],[9876,9000,"road"],[12345,12000,"road"]]){
 const location=house+" Example Road";
 matches=[{...match,matchedAddress:block+" EXAMPLE RD, ALVIN, TX, 77511"}];
 const result=await run({...payload,transcription:"Vehicle fire at "+location},{...candidate,location,evidence:"Vehicle fire"});
 assert.equal(result.state,"map_ready",location);
 assert.equal(result.publicLocation,block+" block of Example Road");
 assert.equal(result.image.mode,mode);
 assert.equal(new URL(geoCalls.at(-1)).searchParams.get("address"),block+" Example Road, Brazoria County, TX");
 assert.equal(new URL(mapCalls.at(-1)).searchParams.get("q"),null);
 assert.equal(result.image.l2,"Example Road");
 assert.equal(Object.hasOwn(result,"location"),false);
}
const before=geoCalls.length;
assert.equal((await run({...payload,transcription:"Vehicle fire at 7 Example Road"},{...candidate,location:"7 Example Road",evidence:"Vehicle fire"})).state,"hold");
assert.equal(geoCalls.length,before);
matches=[match];
assert.equal((await run(payload,candidate,{...env,IMAGE_SHAPE:"tall"})).state,"map_ready");
assert.equal(new URL(mapCalls.at(-1)).searchParams.get("shape"),"square");
console.log("Initial Dispatch strict block verification and map preparation tests passed");
