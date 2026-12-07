// Internal storage primitive; authentication and event identity belong to intake.
export async function holdIntake(db,{eventId,payload,receivedAt}){
  if(typeof eventId!=="string"||!eventId.length||eventId.length>512||
     typeof payload!=="string"||!payload.length||!Number.isSafeInteger(receivedAt)||receivedAt<0)
    throw Error("invalid held intake");
  const inserted=await db.prepare(`INSERT INTO bc_mode_held_intake(event_id,generation,received_at,payload)
    SELECT ?,generation,?,? FROM bc_mode_transition WHERE id=1 AND phase='holding'
    ON CONFLICT(event_id) DO NOTHING RETURNING event_id,generation,state`)
    .bind(eventId,receivedAt,payload).first();
  if(inserted)return {status:"held",event:inserted};
  const existing=await db.prepare("SELECT event_id,generation,state,payload FROM bc_mode_held_intake WHERE event_id=?").bind(eventId).first();
  if(!existing)return {status:"not-held"};
  if(existing.payload!==payload)return {status:"conflict"};
  return {status:"duplicate",event:{event_id:existing.event_id,generation:existing.generation,state:existing.state}};
}
