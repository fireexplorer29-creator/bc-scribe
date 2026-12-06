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
async function bcInitialReview(request, env) {
  const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
  if(request.method!=="GET")return reply({error:"Read-only Initial Dispatch review"},405);
  try{
    const db=dbOf(env);
    if(!db)return reply({error:"Database unavailable"},503);
    const tables=new Set((await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('bc_initial_calls','bc_initial_reviews','bc_initial_publications','bc_initial_second_tones')").all()).results.map(r=>r.name));
    const mode=env.BC_PROCESSING_MODE==="initial"?"initial":"legacy";
    const result={mode,auto_post:env.AUTO_POST==="on",binding_ready:!!env.BC_INITIAL_DISPATCH,counts:[],reviews:[],publications:[],comments:[]};
    if(tables.has("bc_initial_calls"))result.counts=(await db.prepare("SELECT state,COUNT(*) AS count FROM bc_initial_calls GROUP BY state").all()).results;
    if(tables.has("bc_initial_reviews"))result.reviews=(await db.prepare("SELECT call_id,created_at,reason,category,text FROM bc_initial_reviews ORDER BY created_at DESC,call_id DESC LIMIT 50").all()).results;
    if(tables.has("bc_initial_publications"))result.publications=(await db.prepare("SELECT call_id,reserved_at,state,fb_id,text FROM bc_initial_publications ORDER BY reserved_at DESC LIMIT 50").all()).results;
    if(tables.has("bc_initial_second_tones"))result.comments=(await db.prepare("SELECT call_id,original_call_id,reserved_at,state,comment_id FROM bc_initial_second_tones ORDER BY reserved_at DESC LIMIT 50").all()).results;
    return reply(result);
  }catch{return reply({error:"Initial Dispatch review unavailable"},500);}
}
