import upstream, { bcInitialSettings, bcInitialJunkReason } from "./generated/worker.mjs";
import { makeInitialDispatchObject } from "./initial-dispatch-object.mjs";
import { makeInitialPipeline } from "./initial-pipeline.mjs";
import { initialReferences } from "./generated/initial-references.mjs";
import { saveInitialReview } from "./initial-review.mjs";

// Runtime remains locked behind an explicit Cloudflare-only gate. The
// dashboard preference cannot activate this binding or enable paid AI.
const pipeline=makeInitialPipeline({refs:initialReferences,loadSettings:bcInitialSettings,saveReview:saveInitialReview});
export const InitialDispatchCall=makeInitialDispatchObject({
  ...pipeline,junkReason:bcInitialJunkReason,loadSettings:bcInitialSettings,
  runtimeEnabled:env=>env.BC_INITIAL_RUNTIME_ENABLED==="on"
});

export default upstream;
