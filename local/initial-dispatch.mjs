// Initial Dispatch intake foundation. Not connected to live routes yet.
// One record per ThinLine call. Only the exact-call API is permitted.
const id = v => (typeof v === "number" || typeof v === "string") && /^[1-9]\d*$/.test(String(v)) && Number.isSafeInteger(Number(v)) ? String(v) : null;
const text = (v,n) => typeof v === "string" ? v.trim().slice(0,n) : "";
const FIRST = 30000, LEASE = FIRST;
export const INITIAL_DEADLINE_MS = 120000;
const MAX_AGE = INITIAL_DEADLINE_MS;
const readable = payload => Boolean(payload.transcription);
export async function initialSchema(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS bc_initial_calls (call_id TEXT PRIMARY KEY, system_ref TEXT NOT NULL, talkgroup_ref TEXT NOT NULL, received_at INTEGER NOT NULL, due_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3), state TEXT NOT NULL CHECK(state IN ('pending','retrieving','ready','processing','publishing','published','held','skipped','uncertain')), payload TEXT NOT NULL, reason TEXT)"),
    db.prepare("CREATE INDEX IF NOT EXISTS bc_initial_due ON bc_initial_calls(state,due_at)")
  ]);
}
function usable(v, junkReason) {
  const s = text(v,8000);
  return s && !junkReason(s) ? s : "";
}
export async function enqueueInitial(db, alert, junkReason, now = Date.now(), isComplete = readable) {
  const m = alert?.metadata || {};
  const call = id(m.callId), system = id(m.systemRef), tg = id(m.talkgroupRef);
  if (!call || !system || !tg) return {state:"skipped",reason:"missing or invalid call identity"};
  const transcript = usable(alert.transcription,junkReason);
  const candidate = {timestamp:Number.isSafeInteger(alert.timestamp) ? alert.timestamp : null,
    message:text(alert.message,500),metadata:{callId:call,systemRef:system,talkgroupRef:tg,
    systemLabel:text(m.systemLabel,150),talkgroupLabel:text(m.talkgroupLabel,150),toneSetName:text(m.toneSetName,150),alertType:text(m.alertType,50)},
    transcription:transcript};
  const payload = JSON.stringify(candidate);
  const state = transcript && isComplete(candidate) === true ? "ready" : "pending";
  const inserted = await db.prepare("INSERT INTO bc_initial_calls(call_id,system_ref,talkgroup_ref,received_at,due_at,state,payload) VALUES(?,?,?,?,?,?,?) ON CONFLICT(call_id) DO NOTHING RETURNING call_id")
    .bind(call,system,tg,now,now+FIRST,state,payload).first();
  return inserted ? {state,call_id:call} : {state:"duplicate",call_id:call};
}
async function exactTranscript(env,row,junkReason,fetcher,remaining) {
  let host;
  try {
    host = new URL(String(env.TLR_HOST || ""));
  } catch {
    return {reason:"ThinLine host is invalid"};
  }
  const key = String(env.TLR_API_KEY || "").trim();
  if (host.protocol !== "https:" || host.username || host.password || host.search || host.hash || host.pathname !== "/") {
    return {reason:"ThinLine host must be an HTTPS origin"};
  }
  if (!key) return {reason:"ThinLine API key is missing"};

  let response;
  try {
    response = await fetcher(new URL("/api/public/v1/transcripts/" + row.call_id, host).href, {
      method:"GET",headers:{Authorization:"Bearer " + key,Accept:"application/json"},
      redirect:"manual",signal:AbortSignal.timeout(Math.min(8000,remaining))
    });
  } catch (error) {
    const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
    return {reason:timedOut ? "ThinLine transcript request timed out" : "ThinLine transcript request failed"};
  }
  if (response.status >= 300 && response.status < 400) {
    return {reason:"ThinLine transcript endpoint redirected (HTTP " + response.status + ")"};
  }
  if (!response.ok) return {reason:"transcript unavailable (HTTP " + response.status + ")"};

  let data;
  try {
    data = await response.json();
  } catch {
    return {reason:"ThinLine transcript response was not valid JSON"};
  }
  if (id(data?.callId)!==row.call_id || id(data?.systemRef)!==row.system_ref || id(data?.talkgroupRef)!==row.talkgroup_ref) return {reason:"transcript identity mismatch"};
  try {
    const transcript = usable(data.transcript,junkReason);
    return transcript ? {transcript} : {reason:"transcript missing or unreadable"};
  } catch {
    return {reason:"transcript screening failed"};
  }
}
// Reserve each attempt atomically BEFORE network access. Crashed reservations
// consume their attempt; expired leases can never cause a fourth request.
export async function recoverInitialDue(db,env,junkReason,options={}) {
  const {now=Date.now(),clock=Date.now,fetcher=(...a)=>globalThis.fetch(...a),isComplete=readable,callId=null}=options;
  if (callId!==null && !id(callId)) throw Error("invalid call identity");
  const scope=callId===null?"":" AND call_id=?";
  const args=callId===null?[]:[id(callId)];
  await db.prepare("UPDATE bc_initial_calls SET state='skipped',reason='retrieval expired',payload='{}' WHERE (state='pending' OR state='retrieving') AND (received_at<=? OR (state='retrieving' AND attempts=3 AND due_at<=?))"+scope).bind(now-MAX_AGE,now,...args).run();
  const due = (await db.prepare("SELECT call_id FROM bc_initial_calls WHERE state IN ('pending','retrieving') AND attempts<3 AND due_at<=?"+scope+" ORDER BY due_at,call_id LIMIT 5").bind(now,...args).all()).results || [];
  return Promise.all(due.map(async ({call_id})=>{
    const row = await db.prepare("UPDATE bc_initial_calls SET state='retrieving',attempts=attempts+1,due_at=? WHERE call_id=? AND state IN ('pending','retrieving') AND attempts<3 AND due_at<=? RETURNING *").bind(now+LEASE,call_id,now).first();
    if (!row) return {state:"not claimed"};
    let result;
    const deadline=row.received_at+MAX_AGE;
    try {
      const remaining=deadline-clock();
      result=remaining>0?await exactTranscript(env,row,junkReason,fetcher,remaining):{reason:"retrieval expired"};
    } catch { result={reason:"transcript retrieval failed"}; }
    const candidate=JSON.parse(row.payload);
    if(result.transcript) candidate.transcription=result.transcript;
    let complete=false;
    try { complete=Boolean(result.transcript)&&isComplete(candidate)===true; }
    catch { result.reason="completeness check failed"; }
    const expired=clock()>=deadline;
    const state=expired?"skipped":complete?"ready":row.attempts===3?"skipped":"pending";
    const payload=state==="skipped"?"{}":JSON.stringify(candidate);
    const reason=expired?"retrieval expired":complete?null:result.reason||"dispatch information incomplete";
    const next=Math.max(row.received_at+(row.attempts+1)*FIRST,now+FIRST);
    const saved=await db.prepare("UPDATE bc_initial_calls SET state=?,payload=?,reason=?,due_at=? WHERE call_id=? AND state='retrieving' AND attempts=? RETURNING call_id").bind(state,payload,reason,next,call_id,row.attempts).first();
    return {call_id,state:saved ? state : "superseded",attempts:row.attempts};
  }));
}

// One-call alarm adapter. The caller must supply a synchronous, non-AI
// completeness predicate and durable alarm methods. No publication here.
// The future Worker integration must authenticate/allowlist before enqueue.
export async function advanceInitialCall(db,env,junkReason,{callId,alarm,isComplete,clock=Date.now,fetcher=(...a)=>globalThis.fetch(...a)}) {
  const key=id(callId);
  if(!key||typeof isComplete!=="function") throw Error("call identity and completeness check required");
  const read=()=>db.prepare("SELECT * FROM bc_initial_calls WHERE call_id=?").bind(key).first();
  let row=await read();
  if(!row){await alarm.deleteAlarm();return {state:"missing"};}
  const deadline=row.received_at+MAX_AGE;
  const active=state=>["pending","retrieving","ready","processing","publishing"].includes(state);
  const expire=async()=>{
    await expireInitialCall(db,key,clock());
    const current=await read();
    await alarm.deleteAlarm();
    return {state:current.state,deadline};
  };
  if(clock()>=deadline&&active(row.state))return expire();
  if(row.state==="pending"||row.state==="retrieving"){
    if(row.due_at>clock()){
      await alarm.setAlarm(Math.min(row.due_at,deadline));
      return {state:row.state,deadline};
    }
    // Arm crash recovery before any network access. A reservation is never
    // refunded, even if a Worker is interrupted.
    await alarm.setAlarm(Math.min(clock()+FIRST,deadline));
    await recoverInitialDue(db,env,junkReason,{callId:key,now:clock(),clock,fetcher,isComplete});
    row=await read();
    if(clock()>=deadline&&active(row.state))return expire();
    if(row.state==="pending"||row.state==="retrieving"){
      await alarm.setAlarm(Math.min(row.due_at,deadline));
      return {state:row.state,deadline};
    }
  }
  // Stop transcript retrieval. A single deadline watchdog remains until
  // downstream processing finishes, so abandoned raw payloads are erased.
  if(active(row.state)) await alarm.setAlarm(deadline);
  else await alarm.deleteAlarm();
  return {state:row.state,deadline,attempts:row.attempts};
}

// Internal state transitions only. No Facebook or AI call is made here.
// A ready claim is single-use, never automatically retried after interruption.
export async function expireInitialCall(db,callId,now=Date.now()) {
  const key=id(callId);
  if(!key) throw Error("invalid call identity");
  return db.prepare("UPDATE bc_initial_calls SET state=CASE WHEN state='publishing' THEN 'uncertain' ELSE 'skipped' END,reason=CASE WHEN state='publishing' THEN 'publication outcome unknown' ELSE 'dispatch deadline expired' END,payload='{}' WHERE call_id=? AND received_at<=? AND state IN ('pending','retrieving','ready','processing','publishing') RETURNING state").bind(key,now-MAX_AGE).first();
}
export async function claimInitialReady(db,callId,now=Date.now()) {
  const key=id(callId);
  if(!key) throw Error("invalid call identity");
  await expireInitialCall(db,key,now);
  const row=await db.prepare("UPDATE bc_initial_calls SET state='processing',due_at=received_at+? WHERE call_id=? AND state='ready' AND received_at>? RETURNING *").bind(MAX_AGE,key,now-MAX_AGE).first();
  if(!row)return null;
  return {call_id:key,deadline:row.received_at+MAX_AGE,payload:JSON.parse(row.payload)};
}
// Must be called only AFTER all existing owner/category/privacy/map/budget
// gates pass. This reservation is not itself publishing authorization.
export async function reserveInitialPublish(db,callId,now=Date.now()) {
  const key=id(callId);
  if(!key) throw Error("invalid call identity");
  await expireInitialCall(db,key,now);
  const row=await db.prepare("UPDATE bc_initial_calls SET state='publishing',payload='{}' WHERE call_id=? AND state='processing' AND received_at>? RETURNING received_at").bind(key,now-MAX_AGE).first();
  return row?{deadline:row.received_at+MAX_AGE}:null;
}
// Store fixed, non-sensitive terminal reasons. Never reopen a terminal call.
// A confirmed late Facebook success can resolve an uncertain reservation;
// it cannot initiate another publish.
export async function finishInitialCall(db,callId,outcome) {
  const key=id(callId);
  if(!key) throw Error("invalid call identity");
  const rules={
    held:["processing","owner review required"],
    skipped:["processing","not eligible for publication"],
    published:["publishing","publication confirmed"],
    uncertain:["publishing","publication outcome unknown"]
  };
  if(!Object.hasOwn(rules,outcome))throw Error("invalid terminal outcome");
  const [from,reason]=rules[outcome];
  return db.prepare("UPDATE bc_initial_calls SET state=?,reason=?,payload='{}' WHERE call_id=? AND (state=? OR (?='published' AND state='uncertain')) RETURNING state").bind(outcome,reason,key,from,outcome).first();
}
