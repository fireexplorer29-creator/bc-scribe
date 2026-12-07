// Owner-only alert queue, inserted into the generated Worker by build-worker.mjs.
// Existing review authentication and same-origin checks run before this route.
async function bcAlertQueue(request, url, env) {
  const reply = (data, status = 200) => new Response(JSON.stringify(data), {
    status, headers: {"Content-Type":"application/json", "Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff"}
  });
  if (request.method !== "GET") return reply({error:"Read-only alert queue"}, 405);
  const filter = url.searchParams.get("status") || "all";
  const cursor = url.searchParams.get("before");
  if (!["all","new","claimed","done"].includes(filter) ||
      (cursor !== null && (!/^\d+$/.test(cursor) || !Number.isSafeInteger(Number(cursor)) || Number(cursor) < 1)))
    return reply({error:"Invalid alert filter or cursor"}, 400);
  try {
    const db = await store(env);
    const now = Date.now(), stale = now - 15 * 60000;
    const timeZone = env.TIMEZONE || "America/New_York";
    const formatter = new Intl.DateTimeFormat("en-US", {timeZone, year:"numeric", month:"short", day:"numeric", hour:"numeric", minute:"2-digit", timeZoneName:"short"});
    const fmt = ts => ts == null ? null : formatter.format(new Date(Number(ts)));
    const counts = await db.prepare(`SELECT COUNT(*) AS total,
      COUNT(CASE WHEN status='new' THEN 1 END) AS waiting,
      COUNT(CASE WHEN status='claimed' THEN 1 END) AS claimed,
      COUNT(CASE WHEN status='claimed' AND claimed_at < ?1 THEN 1 END) AS stale_claims,
      COUNT(CASE WHEN status='done' THEN 1 END) AS processed,
      MAX(created_at) AS latest,
      MIN(CASE WHEN status IN ('new','claimed') THEN created_at END) AS oldest_pending
      FROM items WHERE kind='alert'`).bind(stale).first();
    const where = ["kind='alert'"], args = [];
    if (filter !== "all") { where.push("status=?"); args.push(filter); }
    if (cursor !== null) { where.push("id<?"); args.push(Number(cursor)); }
    const page = await db.prepare("SELECT id, status, created_at, claimed_at, done_at, urgent, outcome, substr(body,1,12000) AS body, length(body)>12000 AS truncated FROM items WHERE " + where.join(" AND ") + " ORDER BY id DESC LIMIT 26").bind(...args).all();
    const rows = page.results || [], shown = rows.slice(0,25);
    const last = await db.prepare("SELECT MAX(created_at) AS at FROM runlogs").first();
    return reply({
      counts: {total:counts.total, waiting:counts.waiting, claimed:counts.claimed, stale_claims:counts.stale_claims, processed:counts.processed},
      latest_saved:fmt(counts.latest), oldest_pending:fmt(counts.oldest_pending),
      last_runlog:fmt(last?.at), retention_days:Number(env.D1_KEEP_DAYS || 3),
      dispatch_enabled:env.BC_GITHUB_DISPATCH_ENABLED === "on",
      auto_post:String(env.AUTO_POST || "off").toLowerCase() === "on",
      checked_at:fmt(now), time_zone:timeZone, next_before:rows.length>25 ? shown[shown.length-1].id : null,
      alerts:shown.map(r=>({id:r.id,status:r.status,saved:fmt(r.created_at),claimed:fmt(r.claimed_at),processed:fmt(r.done_at),
        reclaimable:r.status==="claimed" && r.claimed_at!=null && r.claimed_at<stale, urgent:!!r.urgent,
        outcome:r.outcome,body:r.body,truncated:!!r.truncated}))
    });
  } catch {
    return reply({error:"Alert queue unavailable"}, 500);
  }
}

// Read-only aggregate of the existing conservative budget ledger.
// No AI calls, secrets, request IDs, transcripts, writes or schema migration.
async function bcAiCost(request, env) {
  const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
  if(request.method!=="GET")return reply({error:"Read-only AI cost monitor"},405);
  try {
    const db=dbOf(env);
    if(!db)return reply({error:"Budget ledger unavailable"},503);
    const now=new Date();
    const p=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now).map(x=>[x.type,x.value]));
    const day=p.year+"-"+p.month+"-"+p.day,month=day.slice(0,7);
    const exists=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='ai_budget_requests'").first();
    if(!exists)return reply({available:false,day,month,reason:"Budget ledger not installed"});
    const rows=(await db.prepare("SELECT budget_day AS day,COUNT(*) AS requests,COUNT(actual_micros) AS settled_requests,COALESCE(SUM(actual_micros),0) AS settled_micros,COALESCE(SUM(CASE WHEN actual_micros IS NULL THEN reserved_micros ELSE 0 END),0) AS reserved_micros FROM ai_budget_requests WHERE budget_day>=? AND budget_day<=? GROUP BY budget_day ORDER BY budget_day DESC").bind(month+"-01",day).all()).results||[];
    const fields=["requests","settled_requests","settled_micros","reserved_micros"];
    const zero=()=>Object.fromEntries(fields.map(k=>[k,0]));
    const total=zero();
    for(const row of rows)for(const k of fields)total[k]+=row[k];
    const today=rows.find(r=>r.day===day)||zero();
    const limit=250000; // Matches ai-budget-schema.sql and ai-budget.mjs.
    const usageExists=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='bc_initial_ai_usage'").first();
    const usage=usageExists?await db.prepare("SELECT COUNT(*) AS alerts,COALESCE(SUM(u.input_tokens),0) AS input_tokens,COALESCE(SUM(u.output_tokens),0) AS output_tokens,COALESCE(SUM(b.actual_micros),0) AS settled_micros FROM bc_initial_ai_usage u JOIN ai_budget_requests b ON b.request_id=u.request_id WHERE b.budget_day>=? AND b.budget_day<=? AND b.actual_micros IS NOT NULL").bind(month+"-01",day).first():null;
    return reply({available:true,day,month,time_zone:"America/Chicago",checked_at:now.toISOString(),daily_limit_micros:limit,
      today,month_to_date:total,remaining_micros:Math.max(0,limit-today.settled_micros-today.reserved_micros),
      days:rows,initial_usage:usage?.alerts?usage:null,token_usage_available:!!usage?.alerts,per_alert_cost_available:!!usage?.alerts});
  } catch {return reply({error:"Budget ledger unavailable"},503);}
}


// Read-only Initial Dispatch review and publication status. Never expose
// raw payload, exact address evidence, tokens, or private provider errors.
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
    result.expired_held_reviews=[];
    if(base.BC_MODE_COORDINATION_ENABLED==="on"){
      const available=await db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('bc_mode_expired_reviews','bc_mode_held_intake')").first();
      if(Number(available.n)===2)result.expired_held_reviews=(await db.prepare("SELECT r.event_id,r.created_at,r.reason,h.received_at,h.state FROM bc_mode_expired_reviews r JOIN bc_mode_held_intake h ON h.event_id=r.event_id ORDER BY r.created_at DESC LIMIT 50").all()).results;
    }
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
