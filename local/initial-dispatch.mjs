// Initial Dispatch intake foundation. Not connected to live routes yet.
// One record per ThinLine call. Only the exact-call API is permitted.
const id = v => (typeof v === "number" || typeof v === "string") && /^[1-9]\d*$/.test(String(v)) && Number.isSafeInteger(Number(v)) ? String(v) : null;
const text = (v,n) => typeof v === "string" ? v.trim().slice(0,n) : "";
const FIRST = 30000, LEASE = 20000, MAX_AGE = 120000;
export async function initialSchema(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS bc_initial_calls (call_id TEXT PRIMARY KEY, system_ref TEXT NOT NULL, talkgroup_ref TEXT NOT NULL, received_at INTEGER NOT NULL, due_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3), state TEXT NOT NULL CHECK(state IN ('pending','retrieving','ready','skipped')), payload TEXT NOT NULL, reason TEXT)"),
    db.prepare("CREATE INDEX IF NOT EXISTS bc_initial_due ON bc_initial_calls(state,due_at)")
  ]);
}
function usable(v, junkReason) {
  const s = text(v,8000);
  return s && !junkReason(s) ? s : "";
}
export async function enqueueInitial(db, alert, junkReason, now = Date.now()) {
  const m = alert?.metadata || {};
  const call = id(m.callId), system = id(m.systemRef), tg = id(m.talkgroupRef);
  if (!call || !system || !tg) return {state:"skipped",reason:"missing or invalid call identity"};
  const transcript = usable(alert.transcription,junkReason);
  const payload = JSON.stringify({timestamp:Number.isSafeInteger(alert.timestamp) ? alert.timestamp : null,
    message:text(alert.message,500),metadata:{callId:call,systemRef:system,talkgroupRef:tg,
    systemLabel:text(m.systemLabel,150),talkgroupLabel:text(m.talkgroupLabel,150),toneSetName:text(m.toneSetName,150),alertType:text(m.alertType,50)},
    transcription:transcript});
  const state = transcript ? "ready" : "pending";
  const inserted = await db.prepare("INSERT INTO bc_initial_calls(call_id,system_ref,talkgroup_ref,received_at,due_at,state,payload) VALUES(?,?,?,?,?,?,?) ON CONFLICT(call_id) DO NOTHING RETURNING call_id")
    .bind(call,system,tg,now,now+FIRST,state,payload).first();
  return inserted ? {state,call_id:call} : {state:"duplicate",call_id:call};
}
async function exactTranscript(env,row,junkReason,fetcher) {
  const host = new URL(String(env.TLR_HOST || ""));
  if (host.protocol !== "https:" || host.username || host.password || host.search || host.hash || host.pathname !== "/" || !String(env.TLR_API_KEY || "").trim()) throw Error("invalid ThinLine configuration");
  const response = await fetcher(new URL("/api/public/v1/transcripts/"+row.call_id,host).href,{
    method:"GET",headers:{Authorization:"Bearer "+String(env.TLR_API_KEY).trim(),Accept:"application/json"},
    redirect:"error",signal:AbortSignal.timeout(8000)
  });
  if (!response.ok) return {reason:"transcript unavailable (HTTP "+response.status+")"};
  const data = await response.json();
  if (id(data?.callId)!==row.call_id || id(data?.systemRef)!==row.system_ref || id(data?.talkgroupRef)!==row.talkgroup_ref) return {reason:"transcript identity mismatch"};
  const transcript = usable(data.transcript,junkReason);
  return transcript ? {transcript} : {reason:"transcript missing or unreadable"};
}
// Reserve each attempt atomically BEFORE network access. Crashed reservations
// consume their attempt; expired leases can never cause a fourth request.
export async function recoverInitialDue(db,env,junkReason,{now=Date.now(),fetcher=(...a)=>globalThis.fetch(...a)}={}) {
  await db.prepare("UPDATE bc_initial_calls SET state='skipped',reason='retrieval expired',payload='{}' WHERE (state='pending' OR state='retrieving') AND (received_at<=? OR (state='retrieving' AND attempts=3 AND due_at<=?))").bind(now-MAX_AGE,now).run();
  const due = (await db.prepare("SELECT call_id FROM bc_initial_calls WHERE state IN ('pending','retrieving') AND attempts<3 AND due_at<=? ORDER BY due_at,call_id LIMIT 5").bind(now).all()).results || [];
  return Promise.all(due.map(async ({call_id})=>{
    const row = await db.prepare("UPDATE bc_initial_calls SET state='retrieving',attempts=attempts+1,due_at=? WHERE call_id=? AND state IN ('pending','retrieving') AND attempts<3 AND due_at<=? RETURNING *").bind(now+LEASE,call_id,now).first();
    if (!row) return {state:"not claimed"};
    let result;
    try { result=await exactTranscript(env,row,junkReason,fetcher); }
    catch { result={reason:"transcript retrieval failed"}; }
    const state=result.transcript ? "ready" : row.attempts===3 ? "skipped" : "pending";
    const payload=state==="skipped" ? "{}" : result.transcript ? JSON.stringify({...JSON.parse(row.payload),transcription:result.transcript}) : row.payload;
    const next=Math.max(row.received_at+(row.attempts+1)*FIRST,now+FIRST);
    const saved=await db.prepare("UPDATE bc_initial_calls SET state=?,payload=?,reason=?,due_at=? WHERE call_id=? AND state='retrieving' AND attempts=? RETURNING call_id").bind(state,payload,result.reason||null,next,call_id,row.attempts).first();
    return {call_id,state:saved ? state : "superseded",attempts:row.attempts};
  }));
}
