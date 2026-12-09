// Explicit second tone only. No AI, new post, map, or automatic retry.
import { screenInitial } from "./initial-preflight.mjs";
import { finishInitialCall, INITIAL_DEADLINE_MS } from "./initial-dispatch.mjs";
import { initialPublishSchema,pageConfig,boundedJson } from "./initial-publish.mjs";
export const SECOND_TONE_MESSAGE="**second tone**";
const WINDOW=600000, COUNTY="Brazoria County, TX";
const titles={"🔥 Possible Structure Fire":"structure_fire","🔥 Possible Vehicle Fire":"vehicle_fire","🔥 Possible Brush Fire":"brush_fire","🔥 Smoke Investigation":"smoke_investigation","⚠️ Possible Gas Leak / Hazmat":"gas_leak_hazmat","⚠️ Reported Transformer Arcing":"transformer_arcing"};
// A bare explicit announcement is supported. Extra incident details are
// not silently ignored: they need a future exact evidence matcher.
const explicit=/^(?:(?:this is (?:the )?|(?:dispatching|sending|sounding) (?:the )?)?(?:second|2nd) (?:set of )?tones?)[.!]?$/i;
const hold=reason=>({state:"held",reason});
export async function secondToneSchema(db){
 await initialPublishSchema(db);
 await db.batch([
  db.prepare("CREATE TABLE IF NOT EXISTS bc_initial_second_tones (call_id TEXT PRIMARY KEY, original_call_id TEXT NOT NULL UNIQUE, fb_post_id TEXT NOT NULL, reserved_at INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('reserved','published','uncertain','cancelled')), comment_id TEXT)"),
  db.prepare("CREATE TRIGGER IF NOT EXISTS bc_initial_second_claim AFTER INSERT ON bc_initial_second_tones BEGIN UPDATE bc_initial_calls SET state='publishing',payload='{}' WHERE call_id=NEW.call_id AND state='processing'; END"),
  db.prepare("CREATE TRIGGER IF NOT EXISTS bc_initial_second_finish AFTER UPDATE OF state ON bc_initial_second_tones BEGIN UPDATE bc_initial_calls SET state=CASE NEW.state WHEN 'published' THEN 'published' WHEN 'cancelled' THEN 'held' ELSE 'uncertain' END,reason=CASE NEW.state WHEN 'published' THEN 'second tone comment confirmed' WHEN 'cancelled' THEN 'second tone cancelled before request' ELSE 'second tone outcome unknown' END,payload='{}' WHERE call_id=NEW.call_id AND state IN ('publishing','uncertain'); END")
 ]);
}
function allowed(env,original){
 const category=titles[original.text.split(" · ")[0]];
 return Object.hasOwn(titles,original.text.split(" · ")[0])&&env.BC_PROCESSING_MODE==="initial"&&env.AUTO_POST==="on"&&env["CATEGORY_"+category.toUpperCase()]==="auto"&&env.COVERAGE_COUNTIES===COUNTY&&env.AUTO_POST_COUNTIES===COUNTY&&env.FB_PAGE_COUNTIES===COUNTY&&!String(env.AUTO_POST_DRAFT_ONLY_COUNTIES||"").split(";").some(c=>c.trim().toLowerCase()===COUNTY.toLowerCase());
}
// Exactly one recent confirmed original on the same channel, and no other
// intervening call on that channel. Even a skipped/held call is a competing
// possibility. This intentionally sacrifices coverage rather than guess.
const matchSql="SELECT p.call_id,p.fb_id,p.page_id,p.text FROM bc_initial_publications p JOIN bc_initial_calls o ON o.call_id=p.call_id JOIN bc_initial_calls c ON c.call_id=? WHERE c.state='processing' AND c.received_at+120000=? AND c.received_at<=? AND c.received_at+120000>? AND o.system_ref=c.system_ref AND o.talkgroup_ref=c.talkgroup_ref AND o.received_at<c.received_at AND p.state='published' AND o.state='published' AND p.confirmed_at<=c.received_at AND p.confirmed_at>=c.received_at-? AND NOT EXISTS(SELECT 1 FROM bc_initial_calls x WHERE x.system_ref=c.system_ref AND x.talkgroup_ref=c.talkgroup_ref AND x.call_id NOT IN (o.call_id,c.call_id) AND x.received_at>=o.received_at AND x.received_at<=?) AND (SELECT COUNT(*) FROM bc_initial_publications q JOIN bc_initial_calls z ON z.call_id=q.call_id WHERE z.system_ref=c.system_ref AND z.talkgroup_ref=c.talkgroup_ref AND q.state IN ('published','reserved','uncertain') AND q.reserved_at>=c.received_at-? AND q.reserved_at<=?)=1";
function matchArgs(claim,now){return [claim.call_id,claim.deadline,now,now,WINDOW,now,WINDOW,now];}
async function settle(db,call,state,comment=null){
 return db.prepare("UPDATE bc_initial_second_tones SET state=?,comment_id=? WHERE call_id=? AND state='reserved' RETURNING state").bind(state,comment,call).first();
}
export async function publishSecondTone({db,claim,refs,loadSettings,clock=Date.now,fetcher=(...a)=>globalThis.fetch(...a)}){
 const payload=claim?.payload,now=clock();
 if(!claim||!Number.isSafeInteger(claim.deadline)||now>=claim.deadline||now<claim.deadline-INITIAL_DEADLINE_MS)return hold("dispatch deadline");
 const reject=async reason=>{await finishInitialCall(db,claim.call_id,"held");return hold(reason);};
 if(screenInitial(payload,refs).state!=="second_tone"||!explicit.test(payload.transcription.trim()))return reject("second tone evidence not unambiguous");
 if(typeof loadSettings!=="function")return reject("strict settings reader required");
 let env,page;
 try{env=await loadSettings();page=pageConfig(env);}catch{return reject("owner settings unavailable");}
 if(!page)return reject("main Page unavailable");
 await secondToneSchema(db);
 const original=await db.prepare(matchSql).bind(...matchArgs(claim,clock())).first();
 if(!original||original.page_id!==page.page||typeof original.fb_id!=="string"||!new RegExp("^"+page.page+"_[1-9]\\d{0,24}$").test(original.fb_id)||!allowed(env,original))return reject("no uniquely eligible original");
 // Re-evaluate match in the atomic insert, not just the earlier read.
 const reserved=await db.prepare("INSERT INTO bc_initial_second_tones(call_id,original_call_id,fb_post_id,reserved_at,state) SELECT ?,m.call_id,m.fb_id,?,'reserved' FROM ("+matchSql+") m WHERE m.call_id=? AND m.fb_id=? AND m.page_id=? ON CONFLICT DO NOTHING RETURNING call_id").bind(claim.call_id,clock(),...matchArgs(claim,clock()),original.call_id,original.fb_id,page.page).first();
 if(!reserved)return reject("second tone already reserved or match changed");
 let fresh,next;
 try{fresh=await loadSettings();next=pageConfig(fresh);}catch{}
 const left=claim.deadline-clock();
 if(!next||!allowed(fresh,original)||next.page!==page.page||next.token!==page.token||next.version!==page.version||left<1000){
  await settle(db,claim.call_id,"cancelled");return hold("settings changed or deadline reached");
 }
 try{
  const remaining=claim.deadline-clock();
  if(remaining<1000){await settle(db,claim.call_id,"cancelled");return hold("dispatch deadline");}
  const r=await fetcher("https://graph.facebook.com/"+page.version+"/"+original.fb_id+"/comments",{method:"POST",headers:{Authorization:"Bearer "+page.token,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({message:SECOND_TONE_MESSAGE}),redirect:"manual",signal:AbortSignal.timeout(Math.min(30000,remaining))});
  const data=await boundedJson(r);
  if(!r.ok||data?.error||typeof data?.id!=="string"||!/^[1-9]\d{0,24}(?:_[1-9]\d{0,24})?$/.test(data.id))throw Error("unconfirmed comment");
  await settle(db,claim.call_id,"published",data.id);
  return {state:"published",comment_id:data.id};
 }catch{await settle(db,claim.call_id,"uncertain");return {state:"uncertain",reason:"check Facebook before manual action"};}
}
