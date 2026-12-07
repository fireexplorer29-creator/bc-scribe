// Pure policy only: no runtime activation or database mutation.
export function transitionDecision({from,to,readiness,externalDrained,intakeHeld,runtimeEnabled}={}){
  if(!["legacy","initial"].includes(from)||!["legacy","initial"].includes(to)||from===to)
    return {allowed:false,reason:"invalid transition"};
  if(intakeHeld!==true)return {allowed:false,reason:"intake not held"};
  if(readiness?.local_clear!==true||!Array.isArray(readiness.blockers)||readiness.blockers.length)
    return {allowed:false,reason:"local blockers or unavailable readiness"};
  if(externalDrained!==true)return {allowed:false,reason:"external drain unverified"};
  if(to==="initial"&&runtimeEnabled!==true)return {allowed:false,reason:"runtime locked"};
  return {allowed:true,reason:"policy checks passed"};
}
