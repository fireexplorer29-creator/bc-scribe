// No AI or publication side effects. The original payload remains in held intake.
export async function preserveExpiredReview(db,event,now=Date.now()){
  if(!event||typeof event.event_id!=="string"||!Number.isSafeInteger(now))throw Error("invalid review");
  await db.prepare("CREATE TABLE IF NOT EXISTS bc_mode_expired_reviews(event_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, reason TEXT NOT NULL)").run();
  await db.prepare("INSERT INTO bc_mode_expired_reviews(event_id,created_at,reason) SELECT event_id,?,? FROM bc_mode_held_intake WHERE event_id=? AND state='replaying' ON CONFLICT(event_id) DO NOTHING").bind(now,"Original Initial Dispatch deadline expired during transition",event.event_id).run();
  return !!(await db.prepare("SELECT event_id FROM bc_mode_expired_reviews WHERE event_id=?").bind(event.event_id).first());
}
