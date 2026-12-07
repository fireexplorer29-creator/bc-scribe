// Internal replay primitives. Never automatically retry an uncertain delivery.
export async function reserveHeldReplay(db,{generation,mode}){
  if(!Number.isSafeInteger(generation)||!["legacy","initial"].includes(mode))throw Error("invalid replay generation");
  return db.prepare(`UPDATE bc_mode_held_intake SET state='replaying'
    WHERE event_id=(SELECT event_id FROM bc_mode_held_intake WHERE state='held'
      ORDER BY received_at,event_id LIMIT 1)
    AND state='held'
    AND EXISTS(SELECT 1 FROM bc_mode_transition WHERE id=1 AND phase='active'
      AND generation=? AND active_mode=?)
    RETURNING event_id,payload,received_at,generation`).bind(generation,mode).first();
}
export async function settleHeldReplay(db,eventId,confirmed){
  if(typeof eventId!=="string"||typeof confirmed!=="boolean")throw Error("invalid replay settlement");
  return db.prepare("UPDATE bc_mode_held_intake SET state=? WHERE event_id=? AND state='replaying' RETURNING event_id,state")
    .bind(confirmed?"released":"uncertain",eventId).first();
}
export function replayDisposition(mode,receivedAt,now=Date.now()){
  if(!["legacy","initial"].includes(mode)||!Number.isSafeInteger(receivedAt)||receivedAt<0||receivedAt>now)throw Error("invalid replay timestamp");
  return mode==="initial"&&now>=receivedAt+120000?"expired-review":"deliver";
}
