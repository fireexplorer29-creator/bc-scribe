// Conservative, deterministic evidence screening. No AI, network or publishing.
// A positive match is readiness for PRIVATE classification, not proof of facts.
const id=v=>(typeof v==="string"||typeof v==="number")&&/^[1-9]\d*$/.test(String(v))&&Number.isSafeInteger(Number(v));
const key=p=>id(p?.metadata?.systemRef)&&id(p?.metadata?.talkgroupRef)?String(p.metadata.systemRef)+"/"+String(p.metadata.talkgroupRef):null;
const second=/\b(?:second|2nd)\s+(?:set\s+of\s+)?tones?\b/i;
const test=/^(?:(?:this is|conducting)\s+)?(?:a\s+)?(?:daily\s+|weekly\s+|scheduled\s+)?(?:pager|radio|tone|tones)\s+test[.!]?(?:\s+(?:only|complete|completed)[.!]?)?$/i;
const locked=/\b(?:suicid(?:e|al)|self[- ]harm|sexual assault|sexual abuse|rape|child abuse|juvenile suspect)\b/i;
const sensitive=/\b(?:overdose|domestic (?:disturbance|violence)|mental health|death investigation|deceased|runaway|cardiac arrest|medical emergency)\b/i;
const typePatterns=[
 ["structure_fire",/\b(?:structure|house|building|residential|commercial) fire\b/i],
 ["vehicle_fire",/\b(?:vehicle|car|truck|automobile) fire\b/i],
 ["brush_fire",/\b(?:brush|grass|woods|wildland) fire\b/i],
 ["outdoor_burn",/\b(?:outdoor burn|controlled burn|burn pile)\b/i],
 ["smoke_investigation",/\b(?:smoke investigation|report of smoke|smoke showing)\b/i],
 ["gas_leak_hazmat",/\b(?:gas leak|hazmat|hazardous materials)\b/i],
 ["wires_trees_down",/\b(?:wires down|power lines? down|tree down|tree across)\b/i],
 ["transformer_arcing",/\b(?:transformer|power lines?) (?:arcing|sparking)\b/i],
 ["crash",/\b(?:vehicle crash|motor vehicle (?:crash|accident|collision)|traffic accident|major accident|minor accident|vehicle collision|rollover)\b/i],
 ["road_closure",/\b(?:road (?:closed|blocked)|road closure)\b/i],
 ["rescue",/\b(?:water rescue|technical rescue|trench rescue|confined space rescue)\b/i],
 ["other",/\b(?:missing person|burglary|robbery|shooting|stabbing|weapons complaint|pursuit|disturbance|airport alert|train collision|landing zone|medical call|medical emergency|overdose|domestic|mental health|death investigation|runaway|public alert)\b/i]
];
// These patterns intentionally recognize a limited set of explicit locations.
// They do not resolve addresses, jurisdiction, spelling or private information.
const roadSuffix="(?:road|rd|street|st|avenue|ave|drive|dr|lane|ln|boulevard|blvd|court|ct|way|parkway|pkwy|circle|cir|trail|trl|highway|hwy)";
const namedRoad="[A-Za-z][A-Za-z0-9' -]{0,55}?\\s+"+roadSuffix+"\\b";
const numberedRoad="(?:FM|CR|SH|US|IH|I|State Highway|County Road|Highway|Hwy|Farm to Market)\\s*-?\\s*\\d{1,5}\\b";
const road="(?:"+numberedRoad+"|"+namedRoad+")";
const address=new RegExp("\\b\\d{1,6}\\s+(?:"+road+"|[A-Za-z][A-Za-z0-9' -]{0,55}?\\s+\\d{1,3}(?:st|nd|rd|th)\\s+"+roadSuffix+"\\b)","i");
const intersection=new RegExp("\\b"+road+"\\s+(?:and|at|near|&|/)\\s+"+road,"i");
const unit=/\b(?:apt|apartment|unit|lot|suite|room)\s*#?\s*[A-Za-z0-9-]+\b/i;
const privateMarker=/\b(?:date of birth|dob|phone number|license plate|driver'?s license|social security)\b|\b\d{3}[-. ]\d{3}[-. ]\d{4}\b/i;
const locationPresent=s=>address.test(s)||intersection.test(s);
export function screenInitial(payload,refs){
  const k=key(payload),channel=k&&refs?.channels?.[k];
  if(!channel||channel.defaultPlace!=="Brazoria County, TX")return {state:"skip",reason:"unapproved channel"};
  const text=typeof payload.transcription==="string"?payload.transcription.trim():"";
  if(!text)return {state:"retrieve",reason:"missing transcript"};
  if(test.test(text))return {state:"skip",reason:"explicit test"};
  if(locked.test(text))return {state:"skip",reason:"locked content indicator"};
  if(second.test(text))return {state:"second_tone",reason:"explicit second-tone wording"};
  if(!channel.canStart)return {state:"skip",reason:"channel cannot start incident"};
  const types=typePatterns.filter(([,re])=>re.test(text)).map(([name])=>name);
  if(!types.length||!locationPresent(text))return {state:"retrieve",reason:"specific incident or location not established"};
  if(sensitive.test(text)||unit.test(text)||privateMarker.test(text))return {state:"hold",reason:"privacy or sensitive content indicator"};
  return {state:"classify",types};
}
export function initialListeningLink(payload,refs,enabled){
  if(enabled!==true)return null;
  const k=key(payload);
  if(!k||!refs?.channels?.[k]?.canStart)return null;
  const list=refs?.feeds?.[k]||[];
  const city=list.filter(f=>f.scope==="city");
  const chosen=city.length?city:list.filter(f=>f.scope==="regional");
  // A city feed is more specific; ambiguous matches are omitted.
  return chosen.length===1?{name:chosen[0].name,url:chosen[0].url}:null;
}
export function checkPrivateCandidate(payload,refs,candidate){
  const pre=screenInitial(payload,refs);
  if(pre.state!=="classify"||candidate?.status!=="candidate")return {state:"hold"};
  const {location,evidence,category}=candidate;
  if(typeof location!=="string"||typeof evidence!=="string"||!payload.transcription.includes(location)||!payload.transcription.includes(evidence)||!locationPresent(location)||unit.test(location)||privateMarker.test(location))return {state:"hold"};
  const match=typePatterns.find(([name])=>name===category||name==="crash"&&["crash_injury","crash_fire_ems","crash_law_only"].includes(category));
  if(!match||!match[1].test(evidence)||!pre.types.includes(match[0])||pre.types.length!==1)return {state:"hold"};
  // Only a private candidate can move to separate location verification.
  // No public text, map coordinates or automatic approval produced here.
  return {state:"verify_location",category,location};
}
