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
