import {runCoordinated} from "./mode-runtime.mjs";
import {readTransition} from "./mode-transition-store.mjs";
import {reserveHeldReplay,settleHeldReplay,replayDisposition} from "./mode-replay.mjs";

// Deliver and review callbacks must await durable acceptance, returning true only
// when acceptance is confirmed. Uncertain deliveries require reconciliation.
export async function replayOne(env,{deliver,review,now=Date.now}){
  if(env.BC_MODE_COORDINATION_ENABLED!=="on")return {status:"disabled"};
  const result=await runCoordinated(env,async effective=>{
    const state=await readTransition(effective.DB);
    if(state.phase!=="active"||state.active_mode!==effective.BC_PROCESSING_MODE)return {status:"paused"};
    const event=await reserveHeldReplay(effective.DB,{generation:state.generation,mode:state.active_mode});
    if(!event)return {status:"empty"};
    let confirmed=false;
    try{
      const disposition=replayDisposition(state.active_mode,event.received_at,now());
      const callback=disposition==="expired-review"?review:deliver;
      confirmed=(await callback(event,effective))===true;
    }catch{
      confirmed=false;
    }
    const settled=await settleHeldReplay(effective.DB,event.event_id,confirmed);
    if(!settled)throw Error("replay settlement unavailable");
    return {status:settled.state,eventId:event.event_id};
  });
  return result.admitted?result.value:{status:"paused"};
}
