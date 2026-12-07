// Admission and transition writes share the same D1 database.
// INSERT SELECT is atomic with respect to the transition state update.
export async function admitProcessing(db,mode,{id=crypto.randomUUID(),now=Date.now()}={}){
  if(mode!=="legacy"&&mode!=="initial")throw Error("invalid processing mode");
  return db.prepare("INSERT INTO bc_mode_admissions (admission_id,generation,mode,admitted_at) SELECT ?,generation,active_mode,? FROM bc_mode_transition WHERE id=1 AND phase='active' AND active_mode=? RETURNING admission_id,generation,mode").bind(id,now,mode).first();
}
export async function releaseProcessing(db,lease){
  if(!lease||typeof lease.admission_id!=="string"||!Number.isSafeInteger(lease.generation))throw Error("invalid admission");
  return db.prepare("DELETE FROM bc_mode_admissions WHERE admission_id=? AND generation=? AND mode=? RETURNING admission_id").bind(lease.admission_id,lease.generation,lease.mode).first();
}
export async function outstandingAdmissions(db){
  const row=await db.prepare("SELECT COUNT(*) AS n FROM bc_mode_admissions").first();
  if(!row||!Number.isSafeInteger(row.n)||row.n<0)throw Error("admission count unavailable");
  return row.n;
}
// Only use for fully awaited work. Detached tasks and external runners
// require their own lifetime tracking before runtime integration.
export async function withProcessingAdmission(db,mode,work){
  const lease=await admitProcessing(db,mode);
  if(!lease)return {admitted:false};
  try{return {admitted:true,value:await work(lease)};}
  finally{await releaseProcessing(db,lease);}
}
