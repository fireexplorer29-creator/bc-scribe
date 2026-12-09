// Isolated Initial Dispatch map preparation. No publication or AI authority.
// Use a block, never a private house number or the original house coordinates.
// Existing upstream image Worker renders the verified point without geocoding.
import { checkPrivateCandidate } from "./initial-preflight.mjs";
const COUNTY="Brazoria County, TX";
const labels={
 structure_fire:["🔥","POSSIBLE STRUCTURE FIRE"],vehicle_fire:["🔥","POSSIBLE VEHICLE FIRE"],
 brush_fire:["🔥","POSSIBLE BRUSH FIRE"],smoke_investigation:["🔥","SMOKE INVESTIGATION"],
 gas_leak_hazmat:["⚠️","POSSIBLE GAS LEAK / HAZMAT"],wires_trees_down:["⚠️","WIRES / TREES DOWN"],
 transformer_arcing:["⚠️","TRANSFORMER ARCING"],crash_injury:["🚗","VEHICLE CRASH"],
 crash_fire_ems:["🚗","VEHICLE CRASH"],road_closure:["⚠️","ROAD CLOSURE"],rescue:["⚠️","RESCUE"]
};
const suffix={ROAD:"RD",STREET:"ST",AVENUE:"AVE",DRIVE:"DR",LANE:"LN",BOULEVARD:"BLVD",COURT:"CT",PARKWAY:"PKWY",CIRCLE:"CIR",TRAIL:"TRL",HIGHWAY:"HWY"};
const norm=s=>String(s).toUpperCase().trim().replace(/\s+/g," ").split(" ").map(w=>suffix[w]||w).join(" ");
const hold=reason=>({state:"hold",reason});
const addr=/^([1-9]\d{0,5}) ((?:[A-Za-z][A-Za-z0-9' -]{0,55} (?:Road|Rd|Street|St|Avenue|Ave|Drive|Dr|Lane|Ln|Boulevard|Blvd|Court|Ct|Way|Parkway|Pkwy|Circle|Cir|Trail|Trl|Highway|Hwy))|(?:(?:FM|CR|SH|US|IH|I|State Highway|County Road|Highway|Hwy|Farm to Market) ?-? ?\d{1,5}))$/i;
export function blockOf(location){
 const m=addr.exec(location);
 if(!m)return null;
 const house=Number(m[1]);
 // Owner privacy rule: tens for two-digit addresses, hundreds for
 // three-digit addresses, thousands for four or more digits.
 const size=house>=1000?1000:house>=100?100:10;
 const n=Math.floor(house/size)*size;
 // Single-digit addresses cannot produce a nonzero block lookup.
 // Hold instead of exposing the original number or inventing a point.
 if(!n)return null;
 const road=m[2].replace(/\s+/g," ").trim();
 return {road,number:n,query:n+" "+road,publicLocation:n+" block of "+road,mapMode:size===1000?"road":"block"};
}
async function boundedBytes(response,limit){
 const declared=Number(response.headers.get("Content-Length")||0);
 if(!response.ok||declared>limit||!response.body)throw Error("invalid response");
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>limit){await reader.cancel();throw Error("response too large");}chunks.push(value);}
 }finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;
}
async function sign(key,params){
 const canon=[...params.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+"="+v).join("&");
 const k=await crypto.subtle.importKey("raw",new TextEncoder().encode(key.trim()),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return [...new Uint8Array(await crypto.subtle.sign("HMAC",k,new TextEncoder().encode(canon)))].map(x=>x.toString(16).padStart(2,"0")).join("").slice(0,40);
}
export function validPng(bytes){
 if(bytes.length<45||![137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n))return false;
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 return view.getUint32(8)===13&&view.getUint32(12)===0x49484452&&view.getUint32(16)>0&&view.getUint32(16)<=4096&&view.getUint32(20)>0&&view.getUint32(20)<=4096&&view.getUint32(bytes.length-12)===0&&view.getUint32(bytes.length-8)===0x49454e44;
}
export async function prepareInitialMap({payload,refs,candidate,env,deadline,clock=Date.now,fetcher=(...a)=>globalThis.fetch(...a)}){
 const checked=checkPrivateCandidate(payload,refs,candidate);
 if(checked.state!=="verify_location"||!Object.hasOwn(labels,checked.category))return hold("candidate requires owner verification");
 const block=blockOf(checked.location);
 if(!block)return hold("location format requires owner verification");
 if(env.COVERAGE_COUNTIES!==COUNTY||!env.IMAGE_WORKER||typeof env.IMAGE_WORKER.fetch!=="function"||typeof env.IMAGE_KEY!=="string"||!env.IMAGE_KEY.trim()||typeof env.IMAGE_BASE!=="string"||["off","none"].includes(String(env.IMAGE_MAP||"").toLowerCase())||String(env.IMAGES||"").toLowerCase()==="off")return hold("map configuration unavailable");
 let imageUrl;
 try{
  imageUrl=new URL(env.IMAGE_BASE);
  if(imageUrl.protocol!=="https:"||imageUrl.username||imageUrl.password||imageUrl.search||imageUrl.hash||imageUrl.pathname!=="/map.png")return hold("map configuration unavailable");
 }catch{return hold("map configuration unavailable");}
 const remaining=()=>Number.isSafeInteger(deadline)?deadline-clock():0;
 if(remaining()<3000)return hold("dispatch deadline");
 try{
  // One strict Census lookup. No paid geocoding fallback, city centroid,
  // house number, or inference from dispatching agency. The Census response
  // must independently report the exact requested block and county FIPS.
  const url=new URL("https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress");
  // The one-line street query accepts state, not county as a city surrogate.
  // Require an unambiguous statewide match, then check county FIPS below.
  for(const [k,v] of Object.entries({address:block.query+", TX",benchmark:"Public_AR_Current",vintage:"Current_Current",layers:"Counties",format:"json"}))url.searchParams.set(k,v);
  const r=await fetcher(url,{redirect:"manual",signal:AbortSignal.timeout(Math.min(8000,remaining()))});
  const data=JSON.parse(new TextDecoder().decode(await boundedBytes(r,256000)));
  const matches=data?.result?.addressMatches;
  if(!Array.isArray(matches)||matches.length!==1)return hold("location not uniquely verified");
  const m=matches[0],counties=m?.geographies?.Counties;
  if(!Array.isArray(counties)||counties.length!==1||counties[0].GEOID!=="48039"||m.addressComponents?.state!=="TX")return hold("county not independently verified");
  if(typeof m.matchedAddress!=="string"||norm(m.matchedAddress.split(",")[0])!==norm(block.query))return hold("block address mismatch");
  const lat=m.coordinates?.y,lon=m.coordinates?.x;
  if(typeof lat!=="number"||typeof lon!=="number"||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180||!lat||!lon)return hold("invalid map coordinates");
  if(remaining()<2000)return hold("dispatch deadline");
  const [e,l1]=labels[checked.category];
  const image={e,l1,l2:block.road.length<=32?block.road:"",l3:"Brazoria Co, TX",mode:block.mapMode,lat:lat.toFixed(5),lon:lon.toFixed(5)};
  for(const [k,v] of Object.entries(image))imageUrl.searchParams.set(k,v);
  // Initial Dispatch uses the owner-approved square graphic: map above
 // the existing color-coded information band and logo. Legacy shape
 // settings remain untouched.
 imageUrl.searchParams.set("shape","square");
  imageUrl.searchParams.set("sig",await sign(env.IMAGE_KEY,imageUrl.searchParams));
  if(remaining()<1000)return hold("dispatch deadline");
  // Service binding only. No public image URL fallback, no map=off,
  // no re-geocoding and no retry. A publisher must upload these bytes.
  const map=await env.IMAGE_WORKER.fetch(new Request(imageUrl,{redirect:"manual",signal:AbortSignal.timeout(Math.min(20000,remaining()))}));
  if(!/^image\/png(?:;|$)/i.test(map.headers.get("Content-Type")||""))return hold("map render unavailable");
  const png=await boundedBytes(map,8*1024*1024);
  if(!validPng(png))return hold("map render invalid");
  if(remaining()<=0)return hold("dispatch deadline");
  return {state:"map_ready",category:checked.category,publicLocation:block.publicLocation,place:COUNTY,image,png};
 }catch{return hold("location or map unavailable");}
}
