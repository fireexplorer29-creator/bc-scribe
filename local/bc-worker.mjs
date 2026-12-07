import { admitRunner, releaseRunner } from "./mode-runner-admission.mjs";
import { replayOne } from "./mode-replay-runtime.mjs";
import { preserveExpiredReview } from "./mode-expired-review.mjs";
import upstream, { bcInitialSettings, bcInitialJunkReason, bcReplayInitialAlert } from "./generated/worker.mjs";
import { budgetOperation } from "./ai-budget.mjs";
import { evidenceOperation } from "./listen-evidence.mjs";
import { dispatchGitHub } from "./github-dispatch.mjs";
import { makeInitialDispatchObject } from "./initial-dispatch-object.mjs";
import { makeInitialPipeline } from "./initial-pipeline.mjs";
import { initialReferences } from "./generated/initial-references.mjs";
import { readTransition } from "./mode-transition-store.mjs";
import { saveInitialReview } from "./initial-review.mjs";

// Runtime remains locked behind an explicit Cloudflare-only gate. The
// dashboard preference cannot activate this binding or enable paid AI.
const pipeline=makeInitialPipeline({refs:initialReferences,loadSettings:bcInitialSettings,saveReview:saveInitialReview});
export const InitialDispatchCall=makeInitialDispatchObject({
  ...pipeline,junkReason:bcInitialJunkReason,loadSettings:bcInitialSettings,
  runtimeEnabled:env=>env.BC_INITIAL_RUNTIME_ENABLED==="on"
});

// Opt-in diagnostic only: report persistent state without changing routing.
async function transitionDiagnostic(env){
  if(env.BC_MODE_COORDINATION_ENABLED!=="on")return {enabled:false};
  try{
    const state=await readTransition(env.DB);
    return {enabled:true,phase:state.phase,active_mode:state.active_mode,generation:state.generation};
  }catch{return {enabled:true,error:"transition state unavailable"};}
}
async function matches(request, secret) {
  if (typeof secret !== "string" || secret.length < 32) return false;
  const supplied = request.headers.get("Authorization") || "";
  const encoder = new TextEncoder();
  const a = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(supplied)));
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode("Bearer " + secret)));
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
function reply(data, status = 200) {
  return Response.json(data, {status, headers: {"Cache-Control": "no-store"}});
}
export default {
  ...upstream,
  async scheduled(event, env, ctx) {
    // Until external runner and alarm admission are integrated, coordination
    // must not start detached legacy work from the scheduled handler.
    if(env.BC_MODE_COORDINATION_ENABLED==="on"){
      const state=await readTransition(env.DB);
      if(state.phase==="active"&&state.active_mode==="initial"&&env.BC_INITIAL_RUNTIME_ENABLED==="on"){
        await replayOne(env,{
          deliver:bcReplayInitialAlert,
          review:(event,effective)=>preserveExpiredReview(effective.DB,event)
        });
      }
      // Legacy scheduled processing remains paused until runner admission is integrated.
      return;
    }
    if (env.BC_PROCESSING_MODE !== "initial" && env.BC_GITHUB_DISPATCH_ENABLED === "on") {
      ctx.waitUntil(dispatchGitHub(event, env).then(result => {
        if (result.attempted) console.log("BC GitHub dispatch", result.status);
        else if (result.status !== "outside slot" && result.status !== "disabled")
          console.log("BC GitHub dispatch skipped", result.status);
      }).catch(() => console.error("BC GitHub dispatch: failed closed")));
    }
    return upstream.scheduled(event, env, ctx);
  },
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if(path==="/mode-coordination/runner"){
      if(!(await matches(request,env.MCP_SECRET)))return reply({error:"not found"},404);
      if(request.method!=="POST")return reply({error:"method not allowed"},405);
      if(env.BC_MODE_COORDINATION_ENABLED!=="on")return reply({error:"coordination disabled"},503);
      try{
        const raw=await request.text();
        if(raw.length>1024)return reply({error:"request too large"},413);
        const input=JSON.parse(raw);
        if(input.op==="admit"){
          const lease=await admitRunner(env.DB,input.run_id,input.attempt);
          return lease?reply({lease}):reply({error:"runner not admitted"},409);
        }
        if(input.op==="release"){
          const released=await releaseRunner(env.DB,input.lease);
          return released?reply({ok:true}):reply({error:"admission not found"},409);
        }
        return reply({error:"invalid operation"},400);
      }catch{return reply({error:"runner admission unavailable"},503);}
    }
    if(path==="/mode-coordination/status"){
      if(!(await matches(request,env.MCP_SECRET)))return reply({error:"not found"},404);
      if(request.method!=="GET")return reply({error:"method not allowed"},405);
      return reply(await transitionDiagnostic(env));
    }
    if (path.startsWith("/listen-evidence/")) {
      if (!(await matches(request, env.MCP_SECRET))) return reply({error: "not found"}, 404);
      if (request.method !== "POST") return reply({error: "method not allowed"}, 405);
      const op = path.slice("/listen-evidence/".length);
      if (!["read", "save"].includes(op)) return reply({error: "not found"}, 404);
      try {
        const body = await request.text();
        if (body.length > 4096) return reply({error: "request too large"}, 413);
        const args = JSON.parse(body);
        if (!args || typeof args !== "object" || Array.isArray(args)) return reply({error: "invalid arguments"}, 400);
        return reply(await evidenceOperation(env.DB, op, args));
      } catch {
        return reply({error: "evidence operation failed"}, 400);
      }
    }
    if (path !== "/budget" && !path.startsWith("/budget/")) return upstream.fetch(request, env, ctx);
    if (!(await matches(request, env.AI_BUDGET_SECRET))) return reply({error: "not found"}, 404);
    if (request.method !== "POST") return reply({error: "method not allowed"}, 405);
    const op = path.slice("/budget/".length);
    if (!["status","reserve","settle"].includes(op)) return reply({error: "not found"}, 404);
    try {
      const body = await request.text();
      if (body.length > 4096) return reply({error: "request too large"}, 413);
      const args = JSON.parse(body || "{}");
      if (!args || typeof args !== "object" || Array.isArray(args)) return reply({error: "invalid arguments"}, 400);
      return reply(await budgetOperation(env.DB, op, args));
    } catch (e) {
      if (String(e.message).includes("daily AI budget exhausted")) return reply({error: "daily budget exhausted"}, 409);
      console.error("Budget operation failed", op);
      return reply({error: "budget operation failed"}, 400);
    }
  }
};
