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
// Deliberately no commit/activation operation until admission and drain
// enforcement exist. A generation check alone cannot prove external drainage.
