import {admitProcessing,releaseProcessing} from "./mode-admission.mjs";
import {readTransition} from "./mode-transition-store.mjs";
import {holdIntake} from "./mode-held-intake.mjs";

// Caller authenticates and filters the event first. Work must await all side effects.
export async function routeAuthenticatedIntake(env,event,work){
  if(env.BC_MODE_COORDINATION_ENABLED!=="on")return {status:"processed",value:await work(env)};
  // Retries of previously held events must not bypass replay reservations.
  const existing=await env.DB.prepare("SELECT payload,state FROM bc_mode_held_intake WHERE event_id=?").bind(event.eventId).first();
  if(existing)return {status:existing.payload===event.payload?"duplicate":"conflict"};
  for(let attempt=0;attempt<3;attempt++){
    const state=await readTransition(env.DB);
    if(state.phase==="holding"){
      const held=await holdIntake(env.DB,event);
      if(held.status!=="not-held")return held;
      continue;
    }
    if(state.active_mode==="initial"&&env.BC_INITIAL_RUNTIME_ENABLED!=="on")
      return {status:"unavailable"};
    const lease=await admitProcessing(env.DB,state.active_mode);
    if(!lease)continue;
    try{
      if(lease.generation!==state.generation)continue;
      return {status:"processed",value:await work({...env,BC_PROCESSING_MODE:lease.mode})};
    }finally{await releaseProcessing(env.DB,lease);}
  }
  return {status:"unavailable"};
}
