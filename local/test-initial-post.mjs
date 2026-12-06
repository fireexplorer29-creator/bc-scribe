import assert from "node:assert/strict";
import { prepareInitialPost,INITIAL_FOOTER } from "./initial-post.mjs";
import { initialReferences as refs } from "./generated/initial-references.mjs";
const now=Date.UTC(2026,11,6,18,0);
const claim={call_id:"111",deadline:now+120000,payload:{timestamp:now,transcription:"Alvin fire respond to a vehicle fire at 1456 Example Road.",metadata:{systemRef:"1",talkgroupRef:"789",talkgroupLabel:"Untrusted 1456"}}};
const candidate={status:"candidate",category:"vehicle_fire",location:"1456 Example Road",evidence:"vehicle fire"};
const png=new Uint8Array(45);png.set([137,80,78,71,13,10,26,10]);const view=new DataView(png.buffer);view.setUint32(8,13);view.setUint32(12,0x49484452);view.setUint32(16,1080);view.setUint32(20,1080);view.setUint32(37,0x49454e44);
const map={state:"map_ready",category:"vehicle_fire",place:"Brazoria County, TX",publicLocation:"1000 block of Example Road",image:{mode:"road",l1:"POSSIBLE VEHICLE FIRE",l2:"Example Road",l3:"Brazoria Co, TX",lat:"29.42",lon:"-95.24"},png};
const env={BC_PROCESSING_MODE:"initial",AUTO_POST:"on",CATEGORY_VEHICLE_FIRE:"auto",COVERAGE_COUNTIES:"Brazoria County, TX",AUTO_POST_COUNTIES:"Brazoria County, TX",FB_PAGE_COUNTIES:"Brazoria County, TX",LISTEN_LINKS_ENABLED:"true"};
const run=(e=env,c=claim,m=map,k=candidate,clock=()=>now)=>prepareInitialPost({claim:c,refs,candidate:k,map:m,env:e,clock});
const good=run();
assert.equal(good.state,"auto_candidate");
assert.equal(good.text.split("\n")[0],"🔥 Possible Vehicle Fire · 1000 block of Example Road · Brazoria County, TX · Dec 6, 2026, 12:00 PM");
assert.equal(good.text,[
 "🔥 Possible Vehicle Fire · 1000 block of Example Road · Brazoria County, TX · Dec 6, 2026, 12:00 PM",
 "🎧 Listen live — Alvin Public Safety: https://radio.bc-scanner.org/l/d4tqSg2jLe",
 "Information is from live scanner transcriptions and may not be complete or accurate.",
 "🎧 Listen to live scanner traffic and receive alerts ➜ https://radio.bc-scanner.org"
].join("\n\n"));
assert.ok(!good.text.includes("Dispatch reported"));
assert.ok(good.text.includes("Alvin Public Safety: https://radio.bc-scanner.org/l/"));
assert.ok(good.text.endsWith(INITIAL_FOOTER));
assert.ok(!good.text.includes("1456"));assert.ok(!good.text.includes("Untrusted"));
assert.equal(run({...env,AUTO_POST:"off"}).state,"draft_candidate");
assert.equal(run({...env,CATEGORY_VEHICLE_FIRE:"post"}).state,"draft_candidate");
assert.equal(run({...env,CATEGORY_VEHICLE_FIRE:"dry"}).state,"draft_candidate");
assert.equal(run({...env,CATEGORY_VEHICLE_FIRE:"skip"}).state,"skip");
assert.equal(run({...env,AUTO_POST_COUNTIES:"Harris County, TX"}).state,"draft_candidate");
assert.equal(run({...env,FB_PAGE_COUNTIES:""}).state,"draft_candidate");
assert.equal(run({...env,AUTO_POST_DRAFT_ONLY_COUNTIES:"Brazoria County, TX"}).state,"draft_candidate");
assert.equal(run({...env,IMAGE_MAP:"none"}).state,"draft_candidate");
assert.equal(run({...env,LISTEN_LINKS_ENABLED:"false"}).text,[
 "🔥 Possible Vehicle Fire · 1000 block of Example Road · Brazoria County, TX · Dec 6, 2026, 12:00 PM",
 "Information is from live scanner transcriptions and may not be complete or accurate.",
 "🎧 Listen to live scanner traffic and receive alerts ➜ https://radio.bc-scanner.org"
].join("\n\n"));
assert.equal(run(env,claim,{...map,publicLocation:"1456 Example Road"}).state,"hold");
assert.equal(run(env,claim,{...map,image:{...map.image,mode:"pin"}}).state,"hold");
assert.equal(run(env,claim,{...map,png:new Uint8Array(0)}).state,"hold");
assert.equal(run(env,claim,map,candidate,()=>claim.deadline).state,"hold");
for(const extra of ["CPR in progress","possible patient","cancelled","no fire","pager test","police staging"]){
 const c={...claim,payload:{...claim.payload,transcription:claim.payload.transcription+" "+extra}};
 assert.equal(run(env,c).state,"hold",extra);
}
assert.equal(run(env,{...claim,payload:{...claim.payload,transcription:claim.payload.transcription+" juvenile arrested"}}).state,"skip");
assert.equal(run(env,{...claim,payload:{...claim.payload,timestamp:now-61*60000}}).state,"hold");
assert.equal(run(env,{...claim,payload:{...claim.payload,timestamp:now+1}}).state,"hold");
console.log("Initial Dispatch deterministic public text and publication policy tests passed");
