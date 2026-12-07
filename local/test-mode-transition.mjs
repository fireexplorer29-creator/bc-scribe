import assert from "node:assert/strict";
import {transitionDecision} from "./mode-transition.mjs";
const ready={from:"legacy",to:"initial",readiness:{local_clear:true,blockers:[]},externalDrained:true,intakeHeld:true,runtimeEnabled:true};
assert.equal(transitionDecision(ready).allowed,true);
for(const patch of [{intakeHeld:false},{externalDrained:false},{runtimeEnabled:false},{readiness:null},{readiness:{local_clear:true,blockers:["queue"]}},{readiness:{local_clear:false,blockers:[]}},{to:"legacy"},{from:"unknown"},{externalDrained:"true"}]){
  assert.equal(transitionDecision({...ready,...patch}).allowed,false,JSON.stringify(patch));
}
assert.equal(transitionDecision().allowed,false);
assert.equal(transitionDecision({...ready,from:"initial",to:"legacy",runtimeEnabled:false}).allowed,true);
console.log("Mode transition policy tests passed");
