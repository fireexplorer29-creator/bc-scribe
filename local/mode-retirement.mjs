// Only unclaimed legacy alerts may be retired. Never delete payloads,
// release claimed work, or alter posts. Caller must establish external drain.
export async function retireLegacyAlerts(db,{generation,externalDrained,now=Date.now()}={}){
  if(!Number.isSafeInteger(generation)||generation<0||externalDrained!==true)
    throw Error("transition drain not verified");
  const result=await db.prepare(`UPDATE items SET status='done',
    outcome='Administratively retired during Initial Dispatch transition; not processed or published',
    done_at=?
    WHERE kind='alert' AND status='new' AND claimed_at IS NULL
    AND EXISTS (SELECT 1 FROM bc_mode_transition WHERE id=1 AND phase='holding'
      AND active_mode='legacy' AND target_mode='initial' AND generation=?)
    AND NOT EXISTS (SELECT 1 FROM bc_mode_admissions)
    AND NOT EXISTS (SELECT 1 FROM items WHERE status='claimed')
    RETURNING id`).bind(now,generation).all();
  return (result.results||[]).map(row=>row.id);
}
// Not an activation operation. The runtime must enforce admission and
// preserve incoming events before this function can be used automatically.
