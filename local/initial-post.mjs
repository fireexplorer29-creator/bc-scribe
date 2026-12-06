// Pure public-text preparation for Initial Dispatch. No writes, network,
// scheduling, or authority to publish. The eventual publisher must recheck
// fresh owner settings, atomic caps/reservations, and the absolute deadline.
import { blockOf,validPng } from "./initial-map.mjs";
import { checkPrivateCandidate,initialListeningLink } from "./initial-preflight.mjs";
import { INITIAL_DEADLINE_MS } from "./initial-dispatch.mjs";
const COUNTY="Brazoria County, TX";
export const INITIAL_FOOTER="Information is from live scanner transcriptions and may not be complete or accurate.\n🎧 Listen to live scanner traffic and receive alerts ➜ https://radio.bc-scanner.org";
// Narrow initial automatic scope: do not imply confirmation, patient
// condition, road blockage, crash mechanism or rescue outcome from a label.
const kinds={
 structure_fire:["🔥","Possible Structure Fire","a possible structure fire"],
 vehicle_fire:["🔥","Possible Vehicle Fire","a possible vehicle fire"],
 brush_fire:["🔥","Possible Brush Fire","a possible brush fire"],
 smoke_investigation:["🔥","Smoke Investigation","a report of smoke"],
 gas_leak_hazmat:["⚠️","Possible Gas Leak / Hazmat","a possible hazardous-materials incident"],
 transformer_arcing:["⚠️","Reported Transformer Arcing","reported transformer or power line arcing"]
};
const locked=/\b(?:suicid\w*|self[- ]harm|sexual(?:ly)? (?:assault|abuse|offen\w+)|rape[ds]?|molest\w*|child abuse|juveniles? (?:suspects?|offenders?|delinquen\w*)|juveniles? (?:\w+ ){0,3}(?:arrested|charged|detained|cited|apprehended|in custody|taken into custody|fled|ran from|wanted)|(?:arrested|charged|detained|apprehended|cited|custody of|chasing|pursuing) (?:\w+ ){0,2}juveniles?)\b/i;
const serious=/\b(?:red patient|black patient|red tag|black tag|DOA|DOS|deceased|fatal\w*|died|dies|killed|dead on arrival|code 900|CPR|cardiac arrest|in (?:full )?arrest|code blue|working a code|pulseless|not breathing|AED|obvious death|unattended death|medical examiner|coroner|(?:accident|KSP) reconstruction)\b/i;
const sensitive=/\b(?:overdos\w*|domestic|mental health|runaway|medical emergency|medical call|patient|injur\w*|unresponsive|entrapment|trapped|victim|suspect|shooting|stabbing|weapon|pursuit|staging|tactical|officer|police)\b/i;
const negation=/\b(?:cancel(?:led|ed|lation)?|disregard|stand down|false alarm|no fire|not a fire|nothing showing|all clear|under control|test(?:ing)?)\b/i;
const dispatch=/\b(?:respond|response|responding|dispatched|dispatch for|dispatch to|page(?:d|ing)? for|tones? for)\b/i;
const hold=reason=>({state:"hold",reason});
const skip=reason=>({state:"skip",reason});
function stamp(ms){
 const parts=new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit",hour12:true}).formatToParts(ms);
 const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
 return p.month+" "+p.day+", "+p.year+", "+p.hour+":"+p.minute+" "+p.dayPeriod;
}
export function prepareInitialPost({claim,refs,candidate,map,env,clock=Date.now}){
 const payload=claim?.payload,transcript=payload?.transcription;
 if(typeof transcript!=="string"||!transcript.trim())return skip("missing dispatch evidence");
 if(locked.test(transcript))return skip("locked content indicator");
 if(serious.test(transcript)||sensitive.test(transcript)||negation.test(transcript))return hold("sensitive or conflicting dispatch evidence");
 const checked=checkPrivateCandidate(payload,refs,candidate);
 if(checked.state!=="verify_location"||!Object.hasOwn(kinds,checked.category)||!dispatch.test(transcript))return hold("incident requires owner verification");
 const category=checked.category;
 const setting=String(env["CATEGORY_"+category.toUpperCase()]||"post");
 if(setting==="skip")return skip("category disabled");
 if(!["auto","post","dry"].includes(setting))return hold("category setting unavailable");
 const now=clock(),deadline=claim.deadline,received=deadline-INITIAL_DEADLINE_MS;
 if(!Number.isSafeInteger(now)||!Number.isSafeInteger(deadline)||received<=0||received>now||now>=deadline)return hold("dispatch deadline");
 // Receipt time is the fallback only when no original timestamp exists.
 // An invalid/future/stale supplied timestamp must not become a fresh post.
 const ts=payload.timestamp==null?received:payload.timestamp;
 const age=Number(env.AUTO_POST_MAX_AGE_MINUTES||60);
 if(!Number.isSafeInteger(ts)||ts<=0||ts>now||!Number.isFinite(age)||age<=0||now-ts>age*60000)return hold("dispatch time unavailable or stale");
 const block=blockOf(checked.location);
 if(!block||map?.state!=="map_ready"||map.category!==category||map.place!==COUNTY||map.publicLocation!==block.publicLocation||map.image?.mode!==block.mapMode||map.image?.q!=null||!(map.png instanceof Uint8Array)||!validPng(map.png))return hold("verified privacy-safe map required");
 const [emoji,title,summary]=kinds[category];
 // No AI prose, raw transcript, raw evidence, house number, unit, patient,
 // arbitrary metadata label or inferred city enters the public text.
 let text=emoji+" "+title+" · "+block.publicLocation+" · "+COUNTY+" · "+stamp(ts)+"\n\nDispatch reported "+summary+".";
 const link=initialListeningLink(payload,refs,["true","on"].includes(String(env.LISTEN_LINKS_ENABLED||"").toLowerCase()));
 if(link&&/^[A-Za-z0-9 /&'-]{1,80}$/.test(link.name)&&/^https:\/\/radio\.bc-scanner\.org\/l\/[A-Za-z0-9_-]+$/.test(link.url))text+="\n\n🎧 Listen live — "+link.name+": "+link.url;
 text+="\n\n"+INITIAL_FOOTER;
 const countyBlocked=String(env.AUTO_POST_DRAFT_ONLY_COUNTIES||"").split(";").some(c=>c.trim().toLowerCase()===COUNTY.toLowerCase());
 const auto=env.BC_PROCESSING_MODE==="initial"&&env.AUTO_POST==="on"&&setting==="auto"&&env.COVERAGE_COUNTIES===COUNTY&&env.AUTO_POST_COUNTIES===COUNTY&&env.FB_PAGE_COUNTIES===COUNTY&&!countyBlocked&&!["off","none"].includes(String(env.IMAGE_MAP||"").toLowerCase())&&String(env.IMAGES||"").toLowerCase()!=="off";
 // A candidate is not authorization. No fallback text-only or other Page.
 return {state:auto?"auto_candidate":"draft_candidate",category,text,image:map.image,png:map.png,deadline};
}
