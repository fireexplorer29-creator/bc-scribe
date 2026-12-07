import {admitProcessing,releaseProcessing} from "./mode-admission.mjs";
// A runner must acquire admission before any AI or MCP work and retain it
// until all work finishes. No timeout-based release of uncertain jobs.
export async function admitRunner(db,runId,attempt){
  if(!/^[1-9][0-9]{0,19}$/.test(String(runId))||!Number.isSafeInteger(attempt)||attempt<1)throw Error("invalid runner identity");
  return admitProcessing(db,"legacy",{id:"github:"+runId+":"+attempt});
}
export async function releaseRunner(db,lease){
  if(!lease||lease.mode!=="legacy"||!/^github:[1-9][0-9]{0,19}:[1-9][0-9]*$/.test(lease.admission_id))throw Error("invalid runner admission");
  return releaseProcessing(db,lease);
}
