async function bcInitialReview(request, env, auth) {
  const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
  if(request.method!=="GET")return reply({error:"Read-only Initial Dispatch review"},405);
  try{
    const db=dbOf(env);
    if(!db)return reply({error:"Database unavailable"},503);
    const tables=new Set((await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('bc_initial_calls','bc_initial_reviews','bc_initial_publications','bc_initial_second_tones','bc_initial_review_actions')").all()).results.map(r=>r.name));
    const mode=env.BC_PROCESSING_MODE==="initial"?"initial":"legacy";
    const base=env.__base||env;
    const canWrite=auth.via==="access"||(auth.via==="token"&&!(base.ACCESS_TEAM&&base.ACCESS_AUD));
    const result={mode,preferred_mode:env.BC_REQUESTED_PROCESSING_MODE==="initial"?"initial":"legacy",auto_post:env.AUTO_POST==="on",binding_ready:!!env.BC_INITIAL_DISPATCH,can_dismiss:canWrite,can_change_mode:canWrite&&!panelOff(base)&&panelAllowed(base,"BC_REQUESTED_PROCESSING_MODE"),counts:[],reviews:[],publications:[],comments:[]};
    try{result.transition=await bcModeReadiness(db,await bcInitialSettings(env));}
    catch{result.transition={counts:{},blockers:["Fresh transition settings unavailable"],local_clear:false,external_drain_verified:false};}
    if(tables.has("bc_initial_calls"))result.counts=(await db.prepare("SELECT state,COUNT(*) AS count FROM bc_initial_calls GROUP BY state").all()).results;
    if(tables.has("bc_initial_reviews")&&tables.has("bc_initial_calls")){
      const actions=tables.has("bc_initial_review_actions");
      const join=actions?" LEFT JOIN bc_initial_review_actions a ON a.call_id=r.call_id":"";
      const dismissed=actions?"a.dismissed_at":"NULL";
      result.reviews=(await db.prepare("SELECT r.call_id,r.created_at,r.reason,r.category,r.text,c.state AS call_state,"+dismissed+" AS dismissed_at FROM bc_initial_reviews r JOIN bc_initial_calls c ON c.call_id=r.call_id"+join+" ORDER BY r.created_at DESC,r.call_id DESC LIMIT 50").all()).results;
    }
    if(tables.has("bc_initial_publications"))result.publications=(await db.prepare("SELECT call_id,reserved_at,state,fb_id,text FROM bc_initial_publications ORDER BY reserved_at DESC LIMIT 50").all()).results;
    if(tables.has("bc_initial_second_tones"))result.comments=(await db.prepare("SELECT call_id,original_call_id,reserved_at,state,comment_id FROM bc_initial_second_tones ORDER BY reserved_at DESC LIMIT 50").all()).results;
    return reply(result);
  }catch{return reply({error:"Initial Dispatch review unavailable"},500);}
}


// Dismissal is an owner-only audit action, not publication or deletion.
// No retry, scheduling, state reopening, or changes to the legacy queue.
async function bcDismissInitialReview(request,env,auth){
  const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
  if(request.method!=="POST")return reply({error:"Method not allowed"},405);
  const base=env.__base||env;
  if(!(auth.via==="access"||(auth.via==="token"&&!(base.ACCESS_TEAM&&base.ACCESS_AUD))))return reply({error:"Owner access required"},403);
  let input;
  try{const raw=await request.text();if(raw.length>1024)return reply({error:"Request too large"},413);input=JSON.parse(raw);}catch{return reply({error:"Invalid request"},400);}
  if(!input||typeof input!=="object"||Object.keys(input).length!==1||typeof input.call_id!=="string"||!/^[1-9]\d{0,15}$/.test(input.call_id)||!Number.isSafeInteger(Number(input.call_id)))return reply({error:"Invalid call identity"},400);
  try{
    const db=dbOf(env);
    if(!db)return reply({error:"Database unavailable"},503);
    const exists=await db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('bc_initial_calls','bc_initial_reviews')").first();
    if(Number(exists.n)!==2)return reply({error:"No held review"},409);
    await db.prepare("CREATE TABLE IF NOT EXISTS bc_initial_review_actions(call_id TEXT PRIMARY KEY,dismissed_at INTEGER NOT NULL)").run();
    const row=await db.prepare("INSERT INTO bc_initial_review_actions(call_id,dismissed_at) SELECT r.call_id,? FROM bc_initial_reviews r JOIN bc_initial_calls c ON c.call_id=r.call_id WHERE r.call_id=? AND c.state='held' ON CONFLICT(call_id) DO NOTHING RETURNING call_id").bind(Date.now(),input.call_id).first();
    if(!row)return reply({error:"Review is not held or already dismissed"},409);
    return reply({ok:true});
  }catch{return reply({error:"Dismissal unavailable"},500);}
}


// Durable reverse deduplication, independent of the runtime enable flag.
// Read only; a database failure propagates rather than replaying the call.
// Batch poll identities so this is not a D1 request per transcript.
export async function bcInitialHistory(env,callIds){
  const found=new Set(),db=dbOf(env);
  if(!db)return found;
  const ids=[...new Set(callIds.filter(v=>(typeof v==="string"||typeof v==="number")&&/^[1-9]\d*$/.test(String(v))&&Number.isSafeInteger(Number(v))).map(String))];
  if(!ids.length)return found;
  if(!await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='bc_initial_calls'").first())return found;
  for(let i=0;i<ids.length;i+=80){
    const batch=ids.slice(i,i+80);
    const rows=await db.prepare("SELECT call_id FROM bc_initial_calls WHERE call_id IN ("+batch.map(()=>"?").join(",")+")").bind(...batch).all();
    for(const r of rows.results||[])found.add(r.call_id);
  }
  return found;
}

// Read-only transition preflight. A clean snapshot is NOT a lock or proof
// that a previous deployment, external runner, or Facebook request drained.
async function bcModeReadiness(db,settings){
  const names=new Set((await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('items','posts','post_pages','bc_initial_calls','bc_initial_publications','bc_initial_second_tones')").all()).results.map(r=>r.name));
  const count=async(table,where)=>names.has(table)?Number((await db.prepare("SELECT COUNT(*) AS n FROM "+table+" WHERE "+where).first()).n):0;
  const counts={
    legacy_queue:await count("items","status IN ('new','claimed')"),
    legacy_scheduled:await count("posts","state='scheduled'"),
    legacy_publishing:await count("posts","state='publishing'"),
    legacy_failed:await count("posts","state='failed'"),
    legacy_copy_pending:await count("post_pages","fb_id IS NULL AND tries<3"),
    initial_active:await count("bc_initial_calls","state IN ('pending','retrieving','ready','processing','publishing')"),
    initial_uncertain:await count("bc_initial_calls","state='uncertain'"),
    photo_unresolved:await count("bc_initial_publications","state IN ('reserved','uncertain')"),
    comment_unresolved:await count("bc_initial_second_tones","state IN ('reserved','uncertain')")
  };
  const blockers=[];
  if(String(settings.AUTO_POST||"off").toLowerCase()!=="off")blockers.push("Turn automatic publishing off");
  if(settings.BC_GITHUB_DISPATCH_ENABLED==="on")blockers.push("Pause Cloudflare GitHub dispatch");
  for(const [key,n] of Object.entries(counts))if(n)blockers.push(key.replaceAll("_"," ")+": "+n);
  return {counts,blockers,local_clear:blockers.length===0,external_drain_verified:false};
}
