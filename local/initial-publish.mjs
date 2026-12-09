// Isolated direct photo publisher. Not wired into production or the DO.
// Caller must supply a strict, fresh owner-settings reader (no fallback).
import { postsDb } from "./generated/worker.mjs";
import { prepareInitialPost } from "./initial-post.mjs";
import { finishInitialCall } from "./initial-dispatch.mjs";
const DUP_MS=10*60000;
const id=v=>typeof v==="string"&&/^[1-9]\d{0,24}$/.test(v);
const validCap=(v,fallback)=>{const n=Number(v??fallback);return Number.isSafeInteger(n)&&n>=0&&n<=10000?n:null;};
const held=reason=>({state:"held",reason});
export async function initialPublishSchema(db){
 // posts is the existing upstream table, initialized by the integration.
 // Do not create a partial substitute for it or ignore its rate limits.
 await db.batch([
  db.prepare("CREATE TABLE IF NOT EXISTS bc_initial_publications (call_id TEXT PRIMARY KEY, incident_key TEXT NOT NULL, page_id TEXT NOT NULL, reserved_at INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('reserved','published','uncertain','cancelled')), fb_id TEXT, confirmed_at INTEGER, text TEXT NOT NULL, image TEXT NOT NULL)"),
  db.prepare("CREATE INDEX IF NOT EXISTS bc_initial_publications_time ON bc_initial_publications(reserved_at,state)"),
  db.prepare("CREATE INDEX IF NOT EXISTS bc_initial_publications_incident ON bc_initial_publications(incident_key,reserved_at)"),
  db.prepare("CREATE TRIGGER IF NOT EXISTS bc_initial_publish_claim AFTER INSERT ON bc_initial_publications BEGIN UPDATE bc_initial_calls SET state='publishing',payload='{}' WHERE call_id=NEW.call_id AND state='processing'; END"),
  db.prepare("CREATE TRIGGER IF NOT EXISTS bc_initial_publish_finish AFTER UPDATE OF state ON bc_initial_publications BEGIN UPDATE bc_initial_calls SET state=CASE NEW.state WHEN 'published' THEN 'published' WHEN 'cancelled' THEN 'held' ELSE 'uncertain' END,reason=CASE NEW.state WHEN 'published' THEN 'publication confirmed' WHEN 'cancelled' THEN 'publication cancelled before request' ELSE 'publication outcome unknown' END,payload='{}' WHERE call_id=NEW.call_id AND state IN ('publishing','uncertain'); END")
 ]);
}
async function digest(s){
 return [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)))].map(x=>x.toString(16).padStart(2,"0")).join("");
}
export function pageConfig(env){
 const page=String(env.FB_PAGE_ID||"").trim(),token=String(env.FB_PAGE_TOKEN||"").trim(),version=String(env.FB_API_VERSION||"v25.0");
 if(!id(page)||!token||/\s/.test(token)||!/^v\d{1,3}\.\d{1,2}$/.test(version)||String(env.PUBLISHER||"facebook").toLowerCase()!=="facebook"||String(env.FB_PAGES||"").trim())return null;
 return {page,token,version};
}
async function reserve(db,claim,post,page,env,now){
 const hour=validCap(env.AUTO_POST_MAX_PER_HOUR,6),day=validCap(env.AUTO_POST_MAX_PER_DAY,30);
 if(hour===null||day===null||!id(claim.call_id)||now>=claim.deadline)return null;
 const incidentKey=await digest(post.category+"\n"+post.text.split("\n",1)[0].split(" · ")[1].toLowerCase().replace(/\s+/g," "));
 // One SQL statement plus trigger: concurrent DOs cannot both pass the
 // same cap or same block/category guard. Unknown outcomes count as attempts.
 // Count existing legacy automatic posts too. Initial publications are not
 // mirrored into posts yet; integration must avoid double-counting them.
 return db.prepare("INSERT INTO bc_initial_publications(call_id,incident_key,page_id,reserved_at,state,text,image) SELECT c.call_id,?,?,?,'reserved',?,? FROM bc_initial_calls c WHERE c.call_id=? AND c.state='processing' AND c.received_at+120000=? AND c.received_at<=? AND c.received_at+120000>? AND NOT EXISTS(SELECT 1 FROM bc_initial_publications p WHERE p.incident_key=? AND p.state!='cancelled' AND p.reserved_at>?) AND ((SELECT COUNT(*) FROM bc_initial_publications WHERE state!='cancelled' AND reserved_at>?)+(SELECT COUNT(*) FROM posts WHERE published_by='worker' AND published_at>?))<? AND ((SELECT COUNT(*) FROM bc_initial_publications WHERE state!='cancelled' AND reserved_at>?)+(SELECT COUNT(*) FROM posts WHERE published_by='worker' AND published_at>?))<? ON CONFLICT(call_id) DO NOTHING RETURNING call_id")
 .bind(incidentKey,page,now,post.text,JSON.stringify(post.image),claim.call_id,claim.deadline,now,now,incidentKey,now-DUP_MS,now-3600000,now-3600000,hour,now-86400000,now-86400000,day).first();
}
async function finish(db,callId,state,fbId=null,confirmed=null){
 return db.prepare("UPDATE bc_initial_publications SET state=?,fb_id=?,confirmed_at=? WHERE call_id=? AND (state='reserved' OR (state='uncertain' AND ?='published')) RETURNING state").bind(state,fbId,confirmed,callId,state).first();
}
export async function boundedJson(r){
 if(!r.body||Number(r.headers.get("Content-Length")||0)>16384)throw Error("invalid response");
 const reader=r.body.getReader();let total=0,s="";const decoder=new TextDecoder();
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>16384){await reader.cancel();throw Error("response too large");}s+=decoder.decode(value,{stream:true});}s+=decoder.decode();return JSON.parse(s);}finally{reader.releaseLock();}
}
export async function publishInitialPhoto({db,claim,refs,candidate,map,loadSettings,clock=Date.now,fetcher=(...a)=>globalThis.fetch(...a)}){
 if(typeof loadSettings!=="function")return held("strict settings reader required");
 let env,post,page;
 try{
  env=await loadSettings();
  post=prepareInitialPost({claim,refs,candidate,map,env,clock});
  page=pageConfig(env);
 }catch{return held("owner settings unavailable");}
 if(post.state!=="auto_candidate"||!page){
  await finishInitialCall(db,claim.call_id,post.state==="skip"?"skipped":"held");
  return held("automatic publication not authorized");
 }
 // Initial mode can run before any upstream post route initializes its schema.
 try{
  await postsDb({DB:db});
  await initialPublishSchema(db);
 }catch{
  await finishInitialCall(db,claim.call_id,"held");
  return held("publishing database unavailable");
 }
 const reservation=await reserve(db,claim,post,page.page,env,clock());
 if(!reservation){
  await finishInitialCall(db,claim.call_id,"held");
  return held("duplicate, limit or expired reservation");
 }
 // Re-read settings immediately before the only external side effect.
 // If settings changed, never substitute a new post or destination.
 let fresh,latest,next;
 try{
  fresh=await loadSettings();
  latest=prepareInitialPost({claim,refs,candidate,map,env:fresh,clock});
  next=pageConfig(fresh);
 }catch{}
 const remaining=claim.deadline-clock();
 if(!next||latest?.state!=="auto_candidate"||latest.text!==post.text||next.page!==page.page||next.version!==page.version||next.token!==page.token||validCap(fresh.AUTO_POST_MAX_PER_HOUR,6)!==validCap(env.AUTO_POST_MAX_PER_HOUR,6)||validCap(fresh.AUTO_POST_MAX_PER_DAY,30)!==validCap(env.AUTO_POST_MAX_PER_DAY,30)||remaining<1000){
  await finish(db,claim.call_id,"cancelled");
  return held("settings changed or deadline reached before upload");
 }
 // Only the main Page, one multipart photo POST. No feed fallback, URL
 // fetch by Facebook, permalink lookup, comment, retries or copy publishing.
 try{
  const form=new FormData();
  form.set("source",new Blob([post.png],{type:"image/png"}),"incident.png");
  form.set("message",post.text);
  form.set("published","true");
  const left=claim.deadline-clock();
  if(left<1000){await finish(db,claim.call_id,"cancelled");return held("deadline before upload");}
  const response=await fetcher("https://graph.facebook.com/"+page.version+"/"+page.page+"/photos",{method:"POST",headers:{Authorization:"Bearer "+page.token},body:form,redirect:"manual",signal:AbortSignal.timeout(Math.min(30000,left))});
  const result=await boundedJson(response);
  // A photo id alone is not a confirmed Page post id. A timeout, malformed
  // response or any error is uncertain; never retry even on HTTP 429.
  const fbId=result?.post_id;
  if(!response.ok||result?.error||typeof fbId!=="string"||!fbId.startsWith(page.page+"_")||!id(fbId.slice(page.page.length+1)))throw Error("unconfirmed photo publication");
  await finish(db,claim.call_id,"published",fbId,clock());
  return {state:"published",fb_id:fbId};
 }catch{
  await finish(db,claim.call_id,"uncertain");
  return {state:"uncertain",reason:"check Facebook before any manual action"};
 }
}
