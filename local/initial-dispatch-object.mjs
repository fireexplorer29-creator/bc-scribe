import { initialSchema, enqueueInitial, advanceInitialCall, claimInitialReady, INITIAL_DEADLINE_MS } from "./initial-dispatch.mjs";

const validId=v=>typeof v==="string" && /^[1-9]\d*$/.test(v) && Number.isSafeInteger(Number(v));
const reply=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
const active=new Set(["pending","retrieving","ready","processing","publishing"]);

// A plain Durable Object class (no platform import needed for unit tests).
// Only the authenticated Worker intake may address this internal binding.
// Injected handlers are code dependencies, never request data or env strings.
export function makeInitialDispatchObject({isComplete,junkReason,onReady,loadSettings=async env=>env,runtimeEnabled=()=>true,clock=Date.now,fetcher=(...a)=>globalThis.fetch(...a)}={}) {
  const configured=[isComplete,junkReason,onReady].every(f=>typeof f==="function");
  return class {
    constructor(state,env) {
      this.storage=state.storage;
      this.env=env;
      this.tail=Promise.resolve();
      this.schema=null;
    }
    serial(fn) {
      const next=this.tail.then(fn);
      this.tail=next.catch(()=>{});
      return next;
    }
    async init() {
      if(!this.schema)this.schema=initialSchema(this.env.DB).catch(e=>{this.schema=null;throw e;});
      await this.schema;
    }
    enabled(){return configured&&this.env.BC_PROCESSING_MODE==="initial"&&runtimeEnabled(this.env);}
    fetch(request) { return this.serial(()=>this.intake(request)); }
    alarm() { return this.serial(()=>this.advance()); }
    async intake(request) {
      if(request.method!=="POST"||new URL(request.url).pathname!=="/intake")return reply({error:"not found"},404);
      if(!this.enabled()||!this.env.DB)return reply({error:"Initial Dispatch not ready"},503);
      let input;
      try {
        const raw=await request.text();
        if(raw.length>24000)return reply({error:"request too large"},413);
        input=JSON.parse(raw);
      } catch {return reply({error:"invalid request"},400);}
      const a=input?.alert,m=a?.metadata,received=input?.received_at,now=clock();
      if(!validId(m?.callId)||!validId(m?.systemRef)||!validId(m?.talkgroupRef)||!Number.isSafeInteger(received)||received>now)return reply({error:"invalid intake identity"},400);
      if(now>=received+INITIAL_DEADLINE_MS)return reply({state:"skipped",reason:"deadline expired"});
      const key=await this.storage.get("call_id");
      if(key&&key!==m.callId)return reply({error:"call identity mismatch"},409);
      await this.init();
      // Store identity and original receipt atomically before D1 insertion.
      // An interrupted insert or duplicate cannot extend the deadline.
      let first=await this.storage.get("received_at");
      if(!key){first=received;await this.storage.put({call_id:m.callId,received_at:first});}
      else if(!Number.isSafeInteger(first))return reply({error:"original receipt unavailable"},503);
      if(clock()>=first+INITIAL_DEADLINE_MS)return reply({state:"skipped",reason:"deadline expired"});
      const existing=await this.env.DB.prepare("SELECT state FROM bc_initial_calls WHERE call_id=?").bind(m.callId).first();
      if(existing){
        // Do not reset the original deadline, attempts or terminal state.
        // Resume only existing active work after an interrupted intake.
        if(active.has(existing.state))await this.advance();
        return reply({state:"duplicate"});
      }
      // Arm before the D1 insert so a crash after insertion cannot orphan it.
      await this.storage.setAlarm(Math.min(first+30000,first+INITIAL_DEADLINE_MS));
      let settings;
      try{settings=await loadSettings(this.env);}catch{return reply({error:"Initial Dispatch settings unavailable"},503);}
      if(!this.enabled()||settings.BC_PROCESSING_MODE!=="initial")return reply({error:"Initial Dispatch not ready"},503);
      const result=await enqueueInitial(this.env.DB,a,s=>junkReason(s,settings),first,isComplete);
      await this.advance();
      return reply({state:result.state});
    }
    async advance() {
      const key=await this.storage.get("call_id");
      if(!key){await this.storage.deleteAlarm();return;}
      if(!this.env.DB)throw Error("Initial Dispatch database unavailable");
      await this.init();
      let settings;
      if(this.enabled()){try{settings=await loadSettings(this.env);}catch{}}
      if(!this.enabled()||settings?.BC_PROCESSING_MODE!=="initial"){
        await this.env.DB.prepare("UPDATE bc_initial_calls SET state=CASE WHEN state='publishing' THEN 'uncertain' ELSE 'skipped' END,reason='initial mode or settings unavailable',payload='{}' WHERE call_id=? AND state IN ('pending','retrieving','ready','processing','publishing')").bind(key).run();
        await this.storage.deleteAlarm();
        return;
      }
      const result=await advanceInitialCall(this.env.DB,settings,s=>junkReason(s,settings),{callId:key,alarm:this.storage,isComplete,clock,fetcher});
      if(result.state!=="ready")return;
      const claim=await claimInitialReady(this.env.DB,key,clock());
      if(!claim)return;
      // A handler must use the existing atomic publication reservation and
      // finish the state. It must not retry uncertain external side effects.
      // A crash leaves the deadline watchdog armed, not a second AI attempt.
      await onReady({db:this.env.DB,env:this.env,claim,clock});
      const current=await this.env.DB.prepare("SELECT state FROM bc_initial_calls WHERE call_id=?").bind(key).first();
      if(current&&!active.has(current.state))await this.storage.deleteAlarm();
    }
  };
}

// Unconfigured factory export for isolated lifecycle regression tests.
// The real gated class is exported by bc-worker.mjs.
export const InitialDispatchCall=makeInitialDispatchObject();
