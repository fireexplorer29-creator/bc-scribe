import {withProcessingAdmission} from "./mode-admission.mjs";
import {readTransition} from "./mode-transition-store.mjs";

// For fully awaited operations only. Never wrap detached provider work.
export async function runCoordinated(env,work){
  if(env.BC_MODE_COORDINATION_ENABLED!=="on")
    return {admitted:true,value:await work(env)};
  const state=await readTransition(env.DB);
  if(state.phase!=="active")return {admitted:false};
  if(state.active_mode==="initial"&&env.BC_INITIAL_RUNTIME_ENABLED!=="on")
    return {admitted:false};
  // The atomic admission rechecks mode and phase after the state read.
  return withProcessingAdmission(env.DB,state.active_mode,async lease=>{
    if(lease.generation!==state.generation)
      throw Error("transition generation changed");
    return work({...env,BC_PROCESSING_MODE:lease.mode});
  });
}
