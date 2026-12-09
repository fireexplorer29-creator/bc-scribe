import { readFileSync } from "node:fs";

export function addInitialDispatch(code) {
  function replaceChecked(from, to, expected) {
    if (code.split(from).length - 1 !== expected) throw new Error("Initial Dispatch compatibility check failed: " + from);
    code = code.replaceAll(from, () => to);
  }

replaceChecked('const SETTINGS = [', 'const SETTINGS = [\n  stg("BC_REQUESTED_PROCESSING_MODE", "Bot rules", "enum", "Preferred processing mode", "Saved preference only until Initial Dispatch integration is activated. Does not change the running engine or auto-post switch.", { def: "legacy", options: ["legacy", "initial"] }),', 1);
// Never replay a call already admitted to Initial Dispatch when returning
// to legacy mode. Filter the entire poll result before context collection.
replaceChecked('  // Oldest first, so items are saved in time order.\n  results.sort', '  const initialSeen = await bcInitialHistory(env, results.map(r=>r.callId));\n  for(let i=results.length-1;i>=0;i--) if(initialSeen.has(String(results[i].callId))) results.splice(i,1);\n  // Oldest first, so items are saved in time order.\n  results.sort',1);
replaceChecked('  if (await alreadySeen(env, callId)) {\n    console.log("webhook:', '  if ((await bcInitialHistory(env,[callId])).has(String(callId))) return json({ok:true,skipped:"call already admitted to Initial Dispatch"});\n  if (await alreadySeen(env, callId)) {\n    console.log("webhook:',1);
replaceChecked('  // Claim it so two publishes can\'t race (cron + button).', '  if (by !== "owner" && env.BC_PROCESSING_MODE === "initial") throw new Error("legacy automatic publication disabled in Initial Dispatch Mode");\n  // Claim it so two publishes can\'t race (cron + button).',1);

// Initial Dispatch mode boundary: opt-in, fail closed until its internal
// event-driven binding is installed. Legacy remains the default.
const scheduledSetup = "      loadJunkPhrases(env); setZone(env);";
replaceChecked(
  scheduledSetup + '\n      await Promise.all([',
  scheduledSetup + '\n      if (env.BC_PROCESSING_MODE === "initial") {\n        await Promise.all([d1Cleanup(env), rotateSettings(env)]);\n        return;\n      }\n      await Promise.all([',
  1
);
replaceChecked(
  '  async fetch(request, env, ctx) {\n    const url = new URL(request.url);',
  '  async fetch(request, env, ctx) {\n    const receivedAt = Date.now();\n    const url = new URL(request.url);',
  1
);
replaceChecked(
  '        return await handleMcp(request, url, env);',
  '        if (env.BC_PROCESSING_MODE === "initial") return json({ok:false,error:"legacy processing disabled in Initial Dispatch Mode"},503);\n        return await handleMcp(request, url, env);',
  1
);
replaceChecked(
  'return await handleAlert(request, url, env, ctx);',
  'return await handleAlert(request, url, env, ctx, receivedAt);',
  1
);
replaceChecked(
  'async function handleAlert(request, url, env, ctx) {',
  'async function handleAlert(request, url, env, ctx, receivedAt = Date.now()) {',
  1
);
replaceChecked(
  '  const callId = meta.callId;\n  if ((await bcInitialHistory(env,[callId])).has(String(callId))) return json({ok:true,skipped:"call already admitted to Initial Dispatch"});\n  if (await alreadySeen(env, callId)) {',
  '  const callId = meta.callId;\n  if (env.BC_PROCESSING_MODE === "initial") {\n    if (!talkgroups.length) return json({ok:false,error:"Initial Dispatch requires an explicit talkgroup allowlist"},503);\n    return bcInitialIntake(alert,env,receivedAt);\n  }\n  if ((await bcInitialHistory(env,[callId])).has(String(callId))) return json({ok:true,skipped:"call already admitted to Initial Dispatch"});\n  if (await alreadySeen(env, callId)) {',
  1
);
replaceChecked(
  '// Builds the alert text and saves it in D1 for the next run.',
  `// Internal binding only: no public Durable Object route or caller-supplied URL.
async function bcInitialIntake(alert,env,receivedAt) {
  const m=alert.metadata || {};
  const valid=v=>(typeof v==="number"||typeof v==="string") && /^[1-9]\\d*$/.test(String(v)) && Number.isSafeInteger(Number(v));
  if(!valid(m.callId)||!valid(m.systemRef)||!valid(m.talkgroupRef)) return json({ok:true,skipped:"invalid call identity"});
  const ns=env.BC_INITIAL_DISPATCH;
  if(!ns||typeof ns.idFromName!=="function"||typeof ns.get!=="function"||!dbOf(env)||!env.SEEN) return json({ok:false,error:"Initial Dispatch binding not ready"},503);
  if(await alreadySeen(env,m.callId)) return json({ok:true,skipped:"legacy call already saved"});
  const db=await store(env);
  if(await db.prepare("SELECT id FROM items WHERE kind='alert' AND call_id=?").bind(String(m.callId)).first()) return json({ok:true,skipped:"legacy call already saved"});
  if(Date.now()>=receivedAt+120000) return json({ok:true,skipped:"dispatch deadline expired"});
  const short=(v,n)=>typeof v==="string"?v.slice(0,n):"";
  const safe={timestamp:Number.isSafeInteger(alert.timestamp)?alert.timestamp:null,
    message:short(alert.message,500),transcription:short(alert.transcription,8000),
    metadata:{callId:String(m.callId),systemRef:String(m.systemRef),talkgroupRef:String(m.talkgroupRef),
      systemLabel:short(m.systemLabel,150),talkgroupLabel:short(m.talkgroupLabel,150),
      toneSetName:short(m.toneSetName,150),alertType:short(m.alertType,50)}};
  try {
    const stub=ns.get(ns.idFromName(String(m.callId)));
    const response=await stub.fetch("https://initial-dispatch.invalid/intake",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({received_at:receivedAt,alert:safe})});
    if(!response.ok) return json({ok:false,error:"Initial Dispatch intake unavailable"},503);
    return json({ok:true,accepted:"initial dispatch"});
  } catch { return json({ok:false,error:"Initial Dispatch intake unavailable"},503); }
}
// Builds the alert text and saves it in D1 for the next run.`,
  1
);
replaceChecked(
  '  // ThinLine transcripts\n  if (env.TLR_HOST && env.TLR_API_KEY) {',
  '  // ThinLine transcripts\n  if (env.BC_PROCESSING_MODE === "initial") out.thinline = "initial dispatch: exact-call retrieval only";\n  else if (env.TLR_HOST && env.TLR_API_KEY) {',
  1
);

// Initialize the shared upstream tables even when legacy routes have never run.
replaceChecked("async function postsDb(env) {", "export async function postsDb(env) {", 1);

// Reuse upstream transcript quality checks with the current settings on
// each synchronous invocation; no additional AI or network dependency.
replaceChecked("function junkReason(text, env) {", `export function bcInitialJunkReason(text, env) {
  loadJunkPhrases(env);
  return junkReason(text, env);
}
function junkReason(text, env) {`, 1);

// Strict Initial Dispatch settings adapter; never fall back to stale or
// base values when a permitted dashboard override cannot be read.
replaceChecked("async function withSettings(env) {", `export async function bcInitialSettings(env) {
  const base=env?.__base || env;
  if(!base || !dbOf(base)) throw Error("settings database unavailable");
  if(panelOff(base)) return base;
  const rows=await panelRows(base,true);
  const out={...base};
  for(const r of rows){
    if(!panelAllowed(base,r.key)) continue;
    const def=settingDef(r.key);
    if(!def || Boolean(r.secret)!==(def.type==="secret")) throw Error("invalid setting type");
    const value=r.secret?(await secretOf(base,r)).v:r.value;
    if(typeof value!=="string") throw Error("setting unavailable");
    out[r.key]=cleanSetting(base,def,value);
  }
  return out;
}
async function withSettings(env) {`,1);

// Initial intake must not use the legacy settings fallback for filters.
replaceChecked('  const meta = alert.metadata || {};\n\n  // Filters', '  if (env.BC_PROCESSING_MODE === "initial") {\n    try { env = await bcInitialSettings(env); }\n    catch { return json({ok:false,error:"Initial Dispatch settings unavailable"},503); }\n  }\n  const meta = alert.metadata || {};\n\n  // Filters', 1);


// Keep Initial Dispatch review under the upstream review authentication.
replaceChecked(
  '  const db = await postsDb(env);\n  const body = request.method === "POST" ? safeParse(await request.text()) || {} : {};',
  '  if (route === "initial-review") return bcInitialReview(request, env, auth);\n  if (route === "initial-review/dismiss") return bcDismissInitialReview(request, env, auth);\n  const db = await postsDb(env);\n  const body = request.method === "POST" ? safeParse(await request.text()) || {} : {};',
  1
);
replaceChecked('async function handleReview(request, url, env, ctx) {',
  readFileSync(new URL("./initial-review-worker.js", import.meta.url), "utf8") + '\nasync function handleReview(request, url, env, ctx) {', 1);

const htmlLine = code.match(/^const REVIEW_HTML = (".*");$/m);
if (!htmlLine) throw new Error("Missing upstream embedded review HTML");
let html = JSON.parse(htmlLine[1]);
for (const [from, to] of [
  ['const TABS = [["draft", "Drafts"],', 'const TABS = [["initial-review", "Initial Dispatch"], ["draft", "Drafts"],'],
  ['let state = { tab: "draft", list: null, post: null };', 'let state = { tab: "initial-review", list: null, post: null };'],
  ['    if (state.tab === "logs") return await showLogs();', '    if (state.tab === "initial-review") return await showInitialReview();\n    if (state.tab === "logs") return await showLogs();'],
  ['["fixes", "radios", "settings"].includes(state.tab)', '["fixes", "radios", "settings", "initial-review"].includes(state.tab)'],
  ['async function showLogs(quiet) {', readFileSync(new URL("./initial-review-ui.js", import.meta.url), "utf8") + '\nasync function showLogs(quiet) {']
]) {
  if (html.split(from).length !== 2) throw new Error("Initial Dispatch review HTML compatibility check failed");
  html = html.replace(from, () => to);
}
replaceChecked(htmlLine[0], "const REVIEW_HTML = " + JSON.stringify(html) + ";", 1);

return code;
}
