// State operations only. Runtime admission and drain enforcement are separate.
export async function readTransition(db){
  const row=await db.prepare("SELECT * FROM bc_mode_transition WHERE id=1").first();
  if(!row)throw Error("transition state unavailable");
  return row;
}
const valid=m=>m==="legacy"||m==="initial";
const generation=g=>Number.isSafeInteger(g)&&g>=0;
export async function beginTransition(db,{from,to,expectedGeneration,now=Date.now()}){
  if(!valid(from)||!valid(to)||from===to||!generation(expectedGeneration))throw Error("invalid transition");
  return db.prepare("UPDATE bc_mode_transition SET phase='holding',target_mode=?,generation=generation+1,updated_at=? WHERE id=1 AND phase='active' AND active_mode=? AND generation=? RETURNING *").bind(to,now,from,expectedGeneration).first();
}
export async function cancelTransition(db,{expectedGeneration,now=Date.now()}){
  if(!generation(expectedGeneration))throw Error("invalid generation");
  return db.prepare("UPDATE bc_mode_transition SET phase='active',target_mode=NULL,generation=generation+1,updated_at=? WHERE id=1 AND phase='holding' AND generation=? RETURNING *").bind(now,expectedGeneration).first();
}
// A generation check alone cannot prove external drainage.

 // Internal primitive only; caller must establish external drainage and durable intake hold.
 // Not wired to any production endpoint.
export async function activateDrainedTransition(db,{expectedGeneration,now=Date.now()}){
  if(!generation(expectedGeneration))throw Error("invalid generation");
  return db.prepare(`UPDATE bc_mode_transition SET active_mode=target_mode,
    phase='active',target_mode=NULL,generation=generation+1,updated_at=?
    WHERE id=1 AND phase='holding' AND generation=?
    AND NOT EXISTS (SELECT 1 FROM bc_mode_admissions)
    AND NOT EXISTS (SELECT 1 FROM bc_mode_held_intake WHERE state IN ('replaying','uncertain'))
    AND NOT EXISTS (SELECT 1 FROM items WHERE status IN ('new','claimed'))
    AND NOT EXISTS (SELECT 1 FROM posts WHERE state IN ('scheduled','publishing','failed'))
    AND NOT EXISTS (SELECT 1 FROM post_pages WHERE fb_id IS NULL AND tries<3)
    AND NOT EXISTS (SELECT 1 FROM bc_initial_calls WHERE state IN ('pending','retrieving','ready','processing','publishing','uncertain'))
    AND NOT EXISTS (SELECT 1 FROM bc_initial_publications WHERE state IN ('reserved','uncertain'))
    AND NOT EXISTS (SELECT 1 FROM bc_initial_second_tones WHERE state IN ('reserved','uncertain'))
    RETURNING *`).bind(now,expectedGeneration).first();
}
