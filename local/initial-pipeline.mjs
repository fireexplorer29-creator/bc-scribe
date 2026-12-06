// Composition layer for Initial Dispatch, still isolated from the live binding.
// Strict settings and review persistence are injected by the future integration.
import { screenInitial,checkPrivateCandidate } from "./initial-preflight.mjs";
import { finishInitialCall,expireInitialCall } from "./initial-dispatch.mjs";
import { formatInitial } from "./initial-formatter.mjs";
import { prepareInitialMap } from "./initial-map.mjs";
import { prepareInitialPost } from "./initial-post.mjs";
import { publishInitialPhoto } from "./initial-publish.mjs";
import { publishSecondTone } from "./initial-second-tone.mjs";
const supported=new Set(["structure_fire","vehicle_fire","brush_fire","smoke_investigation","gas_leak_hazmat","transformer_arcing"]);
export function makeInitialPipeline({refs,loadSettings,saveReview,format=formatInitial,makeMap=prepareInitialMap,photo=publishInitialPhoto,second=publishSecondTone}){
 if(!refs||typeof loadSettings!=="function"||typeof saveReview!=="function")throw Error("strict settings and review storage required");
 return {
  // A terminal screen decision is ready to finalize, not ready to publish.
  // Only missing/insufficient evidence needs the exact-call recovery alarms.
  isComplete:payload=>screenInitial(payload,refs).state!=="retrieve",
  async onReady({db,env,claim,clock=Date.now}){
   const expire=async()=>{await expireInitialCall(db,claim.call_id,clock());return {state:"expired"};};
   const skipped=async()=>{await finishInitialCall(db,claim.call_id,"skipped");return {state:"skipped"};};
   const review=async(reason,post=null)=>{
    if(clock()>=claim.deadline)return expire();
    // Review adapter must persist only fixed reasons and already-safe
    // public text/image spec, never the claim, candidate, raw transcript,
    // exact address, secrets or provider error. No automatic scheduling.
    await saveReview({db,callId:claim.call_id,reason,post:post?{category:post.category,text:post.text,image:post.image}:null});
    await finishInitialCall(db,claim.call_id,"held");
    return {state:"held"};
   };
   if(clock()>=claim.deadline)return expire();
   const pre=screenInitial(claim.payload,refs);
   if(pre.state==="skip"||pre.state==="retrieve")return skipped();
   let settings;
   const fresh=async()=>loadSettings(env);
   try{settings=await fresh();}catch{return review("settings unavailable");}
   if(clock()>=claim.deadline)return expire();
   if(settings?.BC_PROCESSING_MODE!=="initial")return skipped();
   if(pre.state==="hold")return review("sensitive or ambiguous evidence");
   if(pre.state==="second_tone")return second({db,claim,refs,loadSettings:fresh,clock});
   // Unsupported and explicitly skipped categories must not consume AI
   // or geocoding. Mixed types are not safe for automatic classification.
   if(pre.types.length!==1||!supported.has(pre.types[0]))return review("unsupported or mixed incident type");
   if(settings["CATEGORY_"+pre.types[0].toUpperCase()]==="skip")return skipped();
   const candidate=await format({db,env:settings,claim,clock});
   if(clock()>=claim.deadline)return expire();
   if(candidate?.status==="skipped")return skipped();
   if(checkPrivateCandidate(claim.payload,refs,candidate).state!=="verify_location")return review("classification unavailable or unverified");
   // Check the public policy before requesting a map. A missing map is the
   // only permitted reason to continue; all other gates are already known.
   const before=prepareInitialPost({claim,refs,candidate,map:null,env:settings,clock});
   if(before.state==="skip")return skipped();
   if(before.reason!=="verified privacy-safe map required")return review("public policy requires owner review");
   const map=await makeMap({payload:claim.payload,refs,candidate,env:settings,deadline:claim.deadline,clock});
   if(clock()>=claim.deadline)return expire();
   if(map?.state!=="map_ready")return review("verified map unavailable");
   try{settings=await fresh();}catch{return review("settings unavailable");}
   if(clock()>=claim.deadline)return expire();
   if(settings?.BC_PROCESSING_MODE!=="initial")return skipped();
   const post=prepareInitialPost({claim,refs,candidate,map,env:settings,clock});
   if(post.state==="skip")return skipped();
   if(post.state==="draft_candidate")return review("owner approval required",post);
   if(post.state!=="auto_candidate")return review("public policy requires owner review");
   // The publisher independently rechecks settings and atomically reserves
   // the attempt. Never turn an uncertain upload into a new draft or retry.
   return photo({db,claim,refs,candidate,map,loadSettings:fresh,clock});
  }
 };
}
