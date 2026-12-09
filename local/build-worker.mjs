import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { compileInitialReferences } from "./initial-reference-build.mjs";

const source = new URL("../worker/worker.js", import.meta.url);
const directory = new URL("./generated/", import.meta.url);
const output = new URL("./generated/worker.mjs", import.meta.url);

mkdirSync(directory, { recursive: true });
rmSync(output, { force: true });
rmSync(new URL("review.html", directory), { force: true });
rmSync(new URL("initial-references.mjs", directory), { force: true });
const initialReferences = compileInitialReferences(readFileSync(new URL("./channels.csv", import.meta.url), "utf8"), readFileSync(new URL("./listen_links.csv", import.meta.url), "utf8"));

let code = readFileSync(source, "utf8").replace(/\r\n/g, "\n");

function replaceChecked(from, to, expected) {
  const count = code.split(from).length - 1;

  if (count !== expected) {
    throw new Error(
      `Upstream compatibility check failed: ${from}. ` +
      `Expected ${expected}, found ${count}.`
    );
  }

  code = code.replaceAll(from, to);
}

// Upstream now handles TIMEZONE natively. Retain legacy patches until sync succeeds.
if (code.includes('const DEFAULT_ZONE = "America/New_York";') && code.includes("env.TIMEZONE") && code.includes("timeZone: ZONE")) {
  if (code.includes('timeZone: "America/New_York"')) throw new Error("Mixed upstream timezone implementations");
} else {
replaceChecked(
  'timeZone: "America/New_York"',
  'timeZone: env.TIMEZONE || "America/New_York"',
  3
);

replaceChecked(
  "function formatLocalTime(iso)",
  "function formatLocalTime(env, iso)",
  1
);

replaceChecked(
  "formatLocalTime(x.ends)",
  "formatLocalTime(env, x.ends)",
  1
);

replaceChecked(
  "function localTime(ms)",
  "function localTime(env, ms)",
  1
);

replaceChecked(
  "function postOut(r)",
  "function postOut(r, env)",
  1
);

replaceChecked(
  ".map(postOut)",
  ".map((r) => postOut(r, env))",
  2
);

replaceChecked(
  "...postOut(r)",
  "...postOut(r, env)",
  1
);

const calls = [
  ["w.at", 1],
  ["st.at", 3],
  ["r.last_seen", 1],
  ["now", 2],
  ["r.created_at", 5],
  ["r.claimed_at", 1],
  ["r.updated_at", 2],
  ["wx.updated_at", 1],
  ["storm.updated_at", 1],
  ["last.created_at", 1],
  ["r.auto_post_at", 3],
  ["r.published_at", 2],
  ["row.auto_post_at", 1],
  ["Date.now()", 1],
  ["r.checked_at", 1],
  ["x.at", 2],
  ["p.updated_at", 1],
  ["last", 1],
  ["x.created_at", 1]
];

for (const [argument, count] of calls) {
  replaceChecked(
    `localTime(${argument})`,
    `localTime(env, ${argument})`,
    count
  );
}

if (/\blocalTime\((?!env, )/.test(code)) {
  throw new Error("Unrecognized localTime call detected.");
}

if (/\bformatLocalTime\((?!env, )/.test(code)) {
  throw new Error("Unrecognized formatLocalTime call detected.");
}

}

// Native upstream deferral checks raw transcript quality before rewriting it.
if (!code.includes('const noTextYet = webhookJunk === "empty" || webhookJunk === "tone placeholder";') || !code.includes('if (noTextYet && callId != null && canWaitForTranscript(env))')) {
// Evaluate the original transcript before replacing it with a diagnostic string.
replaceChecked(
  '  const webhookJunk = junkReason(alert.transcription);\n  if (webhookJunk) alert.transcription = `(tones were sent, but the transcript was unreadable: ${webhookJunk})`;\n  const hasText = String(alert.transcription || "").trim().length > 0;',
  '  const hasText = String(alert.transcription || "").trim().length > 0;\n  const webhookJunk = junkReason(alert.transcription);\n  if (webhookJunk) alert.transcription = `(tones were sent, but the transcript was unreadable: ${webhookJunk})`;',
  1
);

}

// Recover only untouched alerts, retaining their original metadata and size limit.
const nativePollRecovery = '    const junk = junkReason(r.transcript);\n    let kw = null;';
const legacyPollRecovery = '    const junk = junkReason(r.transcript);\n    if (junk && !pending) continue;';
const recoveryAnchor = code.includes(nativePollRecovery) ? nativePollRecovery : legacyPollRecovery;
replaceChecked(
  recoveryAnchor,
  `    const junk = junkReason(r.transcript);
    if (!junk && r.callId != null && String(env.BC_RECOVER_TRANSCRIPTS || "").toLowerCase() === "on") {
      const db = await store(env);
      const marker = '📻 "(tones were sent, but the transcript was unreadable: empty)"';
      const row = await db.prepare("SELECT id, body FROM items WHERE kind='alert' AND status='new' AND call_id=?1").bind(String(r.callId)).first();
      if (row && row.body.split("\\n")[1] === marker) {
        const lines = row.body.split("\\n");
        const ref = refsText(r.systemRef, r.talkgroupRef);
        if (ref && lines[0].endsWith(" " + ref)) {
          const raw = String(r.transcript).trim().replace(/\\s+/g, " ");
          const room = (parseInt(env.MAX_CHARS || "280", 10) || 280) - lines.filter((_, i) => i !== 1).join("\\n").length - 6;
          if (room >= 20) {
            lines[1] = '📻 "' + (raw.length > room ? raw.slice(0, room - 1).trimEnd() + "…" : raw) + '"';
            await db.prepare("UPDATE items SET body=?1 WHERE id=?2 AND status='new' AND body=?3").bind(lines.join("\\n"), row.id, row.body).run();
          }
        }
        continue;
      }
    }
    ` + recoveryAnchor.split("\n").slice(1).join("\n"),
  1
);

// Store the owner's preferred mode without changing the active engine.
// Runtime activation is deliberately separate until transition tests pass.
replaceChecked('const SETTINGS = [', 'const SETTINGS = [\n  stg("BC_REQUESTED_PROCESSING_MODE", "Bot rules", "enum", "Preferred processing mode", "Saved preference only until Initial Dispatch integration is activated. Does not change the running engine or auto-post switch.", { def: "legacy", options: ["legacy", "initial"] }),', 1);

// Restrict dashboard overrides to explicitly approved presentation and bot settings.
// Apply the same lock set to the UI, writes, and effective environment.
replaceChecked(
  'function settingsLocked(env) { return new Set(String(env.SETTINGS_LOCK || "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean)); }',
  `function settingsLocked(env) {
  const allowed = new Set(["BC_REQUESTED_PROCESSING_MODE", "AUTO_POST", "IMAGE_MAP", "IMAGE_SHAPE", "IMAGES", "STORM_MODE", "STORM_ROUNDUP", "STORM_THRESHOLD", "STORM_END_HOURS", "ROAD_BLOCK_POST"]);
  const locked = new Set(String(env.SETTINGS_LOCK || "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean));
  for (const key of ["STRUCTURE_FIRE","VEHICLE_FIRE","BRUSH_FIRE","OUTDOOR_BURN","SMOKE_INVESTIGATION","GAS_LEAK","HAZMAT","WIRES_TREES_DOWN","TRANSFORMER_ARCING","CRASH_INJURY","CRASH_FIRE_EMS","CRASH_LAW_ONLY","TRAIN_COLLISION","RESCUE","MISSING_SEARCH","LANDING_ZONE","FIGHT_DISTURBANCE","BURGLARY_BREAKIN","ROBBERY","SHOOTING_STABBING","WEAPONS_COMPLAINT","PURSUIT","ROAD_CLOSURE","PUBLIC_ALERT","AIRPORT_ALERT","MEDICAL","DOMESTIC","OVERDOSE","MENTAL_HEALTH","DEATH_INVESTIGATION","RUNAWAY"]) allowed.add("CATEGORY_" + key);
  for (const key of ["AUTO_POST_DELAY_MINUTES","AUTO_POST_MAX_PER_HOUR","AUTO_POST_MAX_PER_DAY","AUTO_POST_MAX_AGE_MINUTES","STALE_DRAFT_HOURS","CRASH_AUTO_POST_DELAY_MINUTES","FB_PAGE_ID","FB_PAGE_TOKEN","FB_PAGE_TITLE"]) allowed.add(key);
  for (const key of ["FB_PAGE_COUNTIES","FB_PAGES"]) locked.add(key);
  for (const def of SETTINGS) if (!allowed.has(def.key)) locked.add(def.key);
  return locked;
}`,
  1
);
replaceChecked(
  'function panelAllowed(env, key) { return !CLOUDFLARE_ONLY.includes(key) && !!settingDef(key) && !settingsLocked(env).has(key); }',
  'function panelAllowed(env, key) { return (SETTINGS.some((def) => def.key === key) || ["FB_PAGE_ID","FB_PAGE_TOKEN","FB_PAGE_TITLE"].includes(key)) && !CLOUDFLARE_ONLY.includes(key) && !settingsLocked(env).has(key); }',
  1
);

replaceChecked(
  'if (settingsLocked(env).has(key)) throw new Error(`${key} is locked by SETTINGS_LOCK in Cloudflare`);',
  'if (!panelAllowed(env, key)) throw new Error(`${key} is locked by BC Scribe settings policy`);',
  1
);

// Respect the legacy key's lock when reading grandfathered panel settings.
const legacyGasPanel = 'if (r.key === "CATEGORY_GAS_LEAK_HAZMAT" && !r.secret)';
if (code.includes(legacyGasPanel)) {
  replaceChecked(legacyGasPanel, 'if (r.key === "CATEGORY_GAS_LEAK_HAZMAT" && !r.secret && !String(env.SETTINGS_LOCK || "").toUpperCase().split(",").some(key => key.trim() === r.key))', 1);
}

// Official weather alerts have no BC incident classification. Keep them in owner review.
if (code.includes('function wxPostMode(env)')) {
  const nwsDecision = code.match(/^    const allowed = countyList\(env\.AUTO_POST_COUNTIES\);\n(?:    .*\n){5}    if \(evMode === "auto" && !why\) \{\n(?:      .*\n){2}    \}/m);
  if (!nwsDecision || !nwsDecision[0].includes('publishPost(env, r.id, "nws")')) {
    throw new Error("Upstream compatibility check failed: NWS automatic publishing");
  }
  replaceChecked(nwsDecision[0], '    const why = events.get(String(last.p.event).toLowerCase()) === "auto" ? "official weather alert requires owner approval" : null;', 1);
}

// Store model-reported classification separately; it is not publishing authorization.
replaceChecked('    postsSchemaReady = db.batch([', '    postsSchemaReady = db.batch([\n      db.prepare("CREATE TABLE IF NOT EXISTS bc_post_classification (post_id INTEGER PRIMARY KEY, category TEXT NOT NULL, post_version INTEGER NOT NULL)"),', 1);
replaceChecked("text: { type: \"string\" }, incident_id: { type: \"integer\" }, auto_post_minutes: { type: \"integer\" },", "text: { type: \"string\" }, incident_id: { type: \"integer\" }, auto_post_minutes: { type: \"integer\" }, category: { type: \"string\", description: \"Incident category from LOCALRULES; unknown if uncertain. Does not authorize publishing.\" },", 1);
replaceChecked("    const note = String(a.note || \"\").trim().slice(0, 300);\n    await savePostVersion(db, r.id, 1,", "    const category = typeof a.category === \"string\" && /^(structure_fire|vehicle_fire|brush_fire|outdoor_burn|smoke_investigation|gas_leak|hazmat|wires_trees_down|transformer_arcing|crash_injury|crash_fire_ems|crash_law_only|rescue|missing_search|fight_disturbance|burglary_breakin|robbery|shooting_stabbing|weapons_complaint|pursuit|road_closure|public_alert|airport_alert|train_collision|landing_zone|medical|domestic|overdose|mental_health|death_investigation|runaway)$/.test(a.category) ? a.category : \"unknown\";\n    await db.prepare(\"INSERT INTO bc_post_classification (post_id, category, post_version) VALUES (?1, ?2, 1)\").bind(r.id, category).run();\n    const note = String(a.note || \"\").trim().slice(0, 300);\n    await savePostVersion(db, r.id, 1,", 1);


const nativePublish = code.includes('function autoPostHold(env, text, image = null) {');
const autoHoldSignature = nativePublish ? 'function autoPostHold(env, text, image = null) {' : 'function autoPostHold(env, text) {';
const draftHoldCall = nativePublish ? 'autoPostHold(env, text, img)' : 'autoPostHold(env, text)';
const dueHoldCall = nativePublish ? 'autoPostHold(env, r.text, r.image)' : 'autoPostHold(env, r.text)';
if (nativePublish && (!code.includes('SELECT id, version, text, image FROM posts') || !code.includes('publishPost(env, r.id, "worker", r.version)') || !code.includes('AND version = ?4 RETURNING id'))) throw new Error("Incomplete native publishing version safeguards");
// BC classification gate: preserve upstream caps, content and map safeguards.
replaceChecked(autoHoldSignature, "function bcCategoryHold(env, category) {\n  return typeof category === \"string\" && /^(?:structure_fire|vehicle_fire|brush_fire|outdoor_burn|smoke_investigation|gas_leak|hazmat|wires_trees_down|transformer_arcing|crash_injury|crash_fire_ems|crash_law_only|rescue|missing_search|fight_disturbance|burglary_breakin|robbery|shooting_stabbing|weapons_complaint|pursuit|road_closure|public_alert|airport_alert|train_collision|landing_zone)$/.test(category) ? (String(env[\"CATEGORY_\" + category.toUpperCase()] ?? ([\"gas_leak\", \"hazmat\"].includes(category) ? env.CATEGORY_GAS_LEAK_HAZMAT : undefined) ?? \"post\") === \"auto\" ? null : \"category is not enabled for automatic publishing\") : \"incident category requires owner approval\";\n}\nasync function bcStoredCategoryHold(env, db, row) {\n  const c = await db.prepare(\"SELECT category, post_version FROM bc_post_classification WHERE post_id = ?1\").bind(row.id).first();\n  if (!c || c.post_version !== row.version) return \"missing or stale incident classification\";\n  return bcCategoryHold(env, c.category);\n}\n" + autoHoldSignature, 1);
replaceChecked(`let held = scheduled ? ${draftHoldCall} : null;`, `let held = scheduled ? (bcCategoryHold(env, a.category) || ${draftHoldCall}) : null;`, 1);
if (!nativePublish) replaceChecked("SELECT id, text, image FROM posts WHERE state = 'scheduled' AND auto_post_at <= ?1 ORDER BY id LIMIT 5", "SELECT id, text, image, version FROM posts WHERE state = 'scheduled' AND auto_post_at <= ?1 ORDER BY id LIMIT 5", 1);
replaceChecked(`const held = ${dueHoldCall} || mapHold(env, r.image);`, `const held = (await bcStoredCategoryHold(env, db, r)) || ${dueHoldCall} || mapHold(env, r.image);`, 1);
if (!nativePublish) replaceChecked("try { await publishPost(env, r.id, \"worker\"); console.log(\"auto-post published\", r.id); }", "try { await publishPost(env, r.id, \"worker\", r.version); console.log(\"auto-post published\", r.id); }", 1);
replaceChecked("  // Claim it so two publishes can't race (cron + button).", "  if (by !== \"owner\") {\n    if (cur.state !== \"scheduled\") throw new Error(\"automatic publication requires a scheduled post\");\n    const held = String(env.AUTO_POST || \"off\").toLowerCase() !== \"on\" ? \"AUTO_POST is off\" : (await bcStoredCategoryHold(env, db, cur)) || autoPostHold(env, cur.text, cur.image) || mapHold(env, cur.image);\n    if (held) {\n      await changePost(env, cur.id, \"worker\", cur.version, { state: \"draft\", auto_post_at: null }, \"held: \" + held);\n      throw new Error(\"auto-post held: \" + held);\n    }\n  }\n  // Claim it so two publishes can't race (cron + button).", 1);
if (!nativePublish) replaceChecked("WHERE id = ?2 AND state = ?3 RETURNING id\").bind(Date.now(), cur.id, cur.state).first();", "WHERE id = ?2 AND state = ?3 AND version = ?4 RETURNING id\").bind(Date.now(), cur.id, cur.state, cur.version).first();", 1);
replaceChecked("  const next = { ...cur, ...fields };", "  if (cur.state === \"scheduled\" && fields.text != null && fields.text !== cur.text) {\n    fields = { ...fields, state: \"draft\", auto_post_at: null };\n  }\n  const next = { ...cur, ...fields };", 1);


// Fail closed for automatic publishing if either protected county setting or the
// actual place field is absent, ambiguous, or outside the approved coverage.
// New auto-posts must use the current one-line header; legacy posts remain drafts.
replaceChecked(autoHoldSignature, String.raw`function bcCountyHold(env, text) {
  if (env.COVERAGE_COUNTIES !== "Brazoria County, TX" || env.AUTO_POST_COUNTIES !== "Brazoria County, TX") return "Brazoria County publishing limits are not explicitly configured";
  const parts = String(text || "").split("\n", 1)[0].split(" · ").map(p => p.trim());
  if (parts.length !== 3 && parts.length !== 4) return "missing or ambiguous incident place";
  const place = parts[parts.length - 2], date = parts[parts.length - 1];
  if (!/^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}, \d{4}, \d{1,2}:\d{2} (?:AM|PM)$/.test(date)) return "missing or ambiguous incident date";
  if (!/^(?:[^,·]+, )?Brazoria County, TX$/i.test(place) || /\bcounty\b/i.test(place.slice(0, - "Brazoria County, TX".length)) || parts.slice(0, -2).some(p => /\bcounty,\s*[A-Z]{2}\b/i.test(p))) return "incident place is not unambiguously Brazoria County, TX";
  return null;
}
${autoHoldSignature}
  const countyHold = bcCountyHold(env, text);
  if (countyHold) return countyHold;`, 1);

// Show actual main Page settings even before credentials have been entered.
replaceChecked('const source = p && !locked.has(def.key) ? "panel" : cf != null ? "cloudflare" : "default";', 'const source = p && panelAllowed(base, def.key) ? "panel" : cf != null ? "cloudflare" : "default";', 1);
replaceChecked('const pageKeys = rows.map((r) => r.key).filter((k) => !SETTING_BY_KEY.has(k) && settingDef(k));',
  'const pageKeys = [...new Set(["FB_PAGE_ID","FB_PAGE_TOKEN","FB_PAGE_TITLE","FB_PAGE_COUNTIES", ...rows.map((r) => r.key).filter((k) => !SETTING_BY_KEY.has(k) && settingDef(k))])];', 1);
replaceChecked('locked: locked.has(def.key),', 'locked: !panelAllowed(base, def.key),', 1);
// BC uses GitHub Actions, not the optional upstream Claude wake mechanism.
replaceChecked('sec("Claude", [', 'sec("Processing", [', 1);
replaceChecked('env.CLAUDE_FIRE_URL && env.CLAUDE_FIRE_TOKEN ? row("ok", "Main task trigger", "set") : row("bad", "Main task trigger", "missing", "⚙️ Settings → Wakes: the main task trigger address and token, from the scheduled task\'s API trigger."),',
  'row("info", "Processing engine", "OpenAI via GitHub Actions", "Check the TLR Scribe workflow and its processing, scheduling and budget variables in GitHub; this Worker cannot verify them."),', 1);
replaceChecked('env.CLAUDE_FIRE_URL_LIGHT && env.CLAUDE_FIRE_TOKEN_LIGHT ? row("ok", "Light task trigger", "set") : row("info", "Light task trigger", "not set (optional: routine traffic goes to the main task)"),',
  'row("info", "Claude task triggers", "not required for BC Scribe"),', 1);
replaceChecked('row("info", "Last wake", ago(await kv("wake:last"))),', 'row("info", "GitHub runner status", "verify in GitHub Actions"),', 1);

// Resource optimization: preserve the five-minute weather check, but avoid
// rewriting the identical display value (this key has no expiration).
replaceChecked(
  '  await env.SEEN.put("wx:latest", lines.length ? lines.join("\\n") : "none");',
  '  const latestWeather = lines.length ? lines.join("\\n") : "none";\n  if ((await env.SEEN.get("wx:latest")) !== latestWeather) await env.SEEN.put("wx:latest", latestWeather);',
  1
);
// No notification consumer means no reason to scan six hours of run logs
// every minute. D1 run logs and dashboard access are unchanged. If any
// notification or Claude wake destination is configured, retain upstream behavior.
replaceChecked(
  'async function notifyRunlogs(env) {\n  if (!env.SEEN || !dbOf(env)) return;',
  'async function notifyRunlogs(env) {\n  if (!env.SEEN || !dbOf(env)) return;\n  if (!(env.DISCORD_WEBHOOK_LOG || env.DISCORD_WEBHOOK_URL || env.DISCORD_WEBHOOK_POSTS || (env.PUSHOVER_TOKEN && env.PUSHOVER_USER) || (env.CLAUDE_FIRE_URL && env.CLAUDE_FIRE_TOKEN) || (env.CLAUDE_FIRE_URL_LIGHT && env.CLAUDE_FIRE_TOKEN_LIGHT))) return;',
  1
);

// Never replay a call already admitted to Initial Dispatch when returning
// to legacy mode. Filter the entire poll result before context collection.
replaceChecked('  // Oldest first, so items are saved in time order.\n  results.sort', '  const initialSeen = await bcInitialHistory(env, results.map(r=>r.callId));\n  for(let i=results.length-1;i>=0;i--) if(initialSeen.has(String(results[i].callId))) results.splice(i,1);\n  // Oldest first, so items are saved in time order.\n  results.sort',1);
replaceChecked('  if (await alreadySeen(env, callId)) {\n    console.log("webhook:', '  if ((await bcInitialHistory(env,[callId])).has(String(callId))) return json({ok:true,skipped:"call already admitted to Initial Dispatch"});\n  if (await alreadySeen(env, callId)) {\n    console.log("webhook:',1);
replaceChecked('  // Claim it so two publishes can\'t race (cron + button).', '  if (by !== "owner" && env.BC_PROCESSING_MODE === "initial") throw new Error("legacy automatic publication disabled in Initial Dispatch Mode");\n  // Claim it so two publishes can\'t race (cron + button).',1);

// Initial Dispatch mode boundary: opt-in, fail closed until its internal
// event-driven binding is installed. Legacy remains the default.
const scheduledSetup = code.includes('      loadJunkPhrases(env); setZone(env);')
  ? '      loadJunkPhrases(env); setZone(env);' : '      loadJunkPhrases(env);';
replaceChecked(
  scheduledSetup + '\n      await Promise.all([',
  scheduledSetup + '\n      if (env.BC_PROCESSING_MODE === "initial") {\n        await Promise.all([d1Cleanup(env), rotateSettings(env)]);\n        return;\n      }\n      await Promise.all([',
  1
);
replaceChecked(
  '  async fetch(request, env, ctx) {\n    const url = new URL(request.url);',
  '  async fetch(request, env, ctx) {\n    const receivedAt = Date.now();\n    const url = new URL(request.url);',
  1
);
replaceChecked(
  '        return await handleMcp(request, url, env);',
  '        if (env.BC_PROCESSING_MODE === "initial") return json({ok:false,error:"legacy processing disabled in Initial Dispatch Mode"},503);\n        return await handleMcp(request, url, env);',
  1
);
replaceChecked(
  'return await handleAlert(request, url, env, ctx);',
  'return await handleAlert(request, url, env, ctx, receivedAt);',
  1
);
replaceChecked(
  'async function handleAlert(request, url, env, ctx) {',
  'async function handleAlert(request, url, env, ctx, receivedAt = Date.now()) {',
  1
);
replaceChecked(
  '  const callId = meta.callId;\n  if ((await bcInitialHistory(env,[callId])).has(String(callId))) return json({ok:true,skipped:"call already admitted to Initial Dispatch"});\n  if (await alreadySeen(env, callId)) {',
  '  const callId = meta.callId;\n  if (env.BC_PROCESSING_MODE === "initial") {\n    if (!talkgroups.length) return json({ok:false,error:"Initial Dispatch requires an explicit talkgroup allowlist"},503);\n    return bcInitialIntake(alert,env,receivedAt);\n  }\n  if ((await bcInitialHistory(env,[callId])).has(String(callId))) return json({ok:true,skipped:"call already admitted to Initial Dispatch"});\n  if (await alreadySeen(env, callId)) {',
  1
);
replaceChecked(
  '// Builds the alert text and saves it in D1 for the next run.',
  `// Internal binding only: no public Durable Object route or caller-supplied URL.
async function bcInitialIntake(alert,env,receivedAt) {
  const m=alert.metadata || {};
  const valid=v=>(typeof v==="number"||typeof v==="string") && /^[1-9]\\d*$/.test(String(v)) && Number.isSafeInteger(Number(v));
  if(!valid(m.callId)||!valid(m.systemRef)||!valid(m.talkgroupRef)) return json({ok:true,skipped:"invalid call identity"});
  const ns=env.BC_INITIAL_DISPATCH;
  if(!ns||typeof ns.idFromName!=="function"||typeof ns.get!=="function"||!dbOf(env)||!env.SEEN) return json({ok:false,error:"Initial Dispatch binding not ready"},503);
  if(await alreadySeen(env,m.callId)) return json({ok:true,skipped:"legacy call already saved"});
  const db=await store(env);
  if(await db.prepare("SELECT id FROM items WHERE kind='alert' AND call_id=?").bind(String(m.callId)).first()) return json({ok:true,skipped:"legacy call already saved"});
  if(Date.now()>=receivedAt+120000) return json({ok:true,skipped:"dispatch deadline expired"});
  const short=(v,n)=>typeof v==="string"?v.slice(0,n):"";
  const safe={timestamp:Number.isSafeInteger(alert.timestamp)?alert.timestamp:null,
    message:short(alert.message,500),transcription:short(alert.transcription,8000),
    metadata:{callId:String(m.callId),systemRef:String(m.systemRef),talkgroupRef:String(m.talkgroupRef),
      systemLabel:short(m.systemLabel,150),talkgroupLabel:short(m.talkgroupLabel,150),
      toneSetName:short(m.toneSetName,150),alertType:short(m.alertType,50)}};
  try {
    const stub=ns.get(ns.idFromName(String(m.callId)));
    const response=await stub.fetch("https://initial-dispatch.invalid/intake",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({received_at:receivedAt,alert:safe})});
    if(!response.ok) return json({ok:false,error:"Initial Dispatch intake unavailable"},503);
    return json({ok:true,accepted:"initial dispatch"});
  } catch { return json({ok:false,error:"Initial Dispatch intake unavailable"},503); }
}
// Builds the alert text and saves it in D1 for the next run.`,
  1
);
replaceChecked(
  '  // ThinLine transcripts\n  if (env.TLR_HOST && env.TLR_API_KEY) {',
  '  // ThinLine transcripts\n  if (env.BC_PROCESSING_MODE === "initial") out.thinline = "initial dispatch: exact-call retrieval only";\n  else if (env.TLR_HOST && env.TLR_API_KEY) {',
  1
);

// Reuse upstream transcript quality checks with the current settings on
// each synchronous invocation; no additional AI or network dependency.
replaceChecked("function junkReason(text, env) {", `export function bcInitialJunkReason(text, env) {
  loadJunkPhrases(env);
  return junkReason(text, env);
}
function junkReason(text, env) {`, 1);

// Strict Initial Dispatch settings adapter; never fall back to stale or
// base values when a permitted dashboard override cannot be read.
replaceChecked("async function withSettings(env) {", `export async function bcInitialSettings(env) {
  const base=env?.__base || env;
  if(!base || !dbOf(base)) throw Error("settings database unavailable");
  if(panelOff(base)) return base;
  const rows=await panelRows(base,true);
  const out={...base};
  for(const r of rows){
    if(!panelAllowed(base,r.key)) continue;
    const def=settingDef(r.key);
    if(!def || Boolean(r.secret)!==(def.type==="secret")) throw Error("invalid setting type");
    const value=r.secret?(await secretOf(base,r)).v:r.value;
    if(typeof value!=="string") throw Error("setting unavailable");
    out[r.key]=cleanSetting(base,def,value);
  }
  return out;
}
async function withSettings(env) {`,1);

// Initial intake must not use the legacy settings fallback for filters.
replaceChecked('  const meta = alert.metadata || {};\n\n  // Filters', '  if (env.BC_PROCESSING_MODE === "initial") {\n    try { env = await bcInitialSettings(env); }\n    catch { return json({ok:false,error:"Initial Dispatch settings unavailable"},503); }\n  }\n  const meta = alert.metadata || {};\n\n  // Filters', 1);

// Private, read-only alert queue: keep upstream files unchanged.
replaceChecked(
  '  const db = await postsDb(env);\n  const body = request.method === "POST" ? safeParse(await request.text()) || {} : {};',
  '  if (route === "alert-queue") return bcAlertQueue(request, url, env);\n  if (route === "ai-cost") return bcAiCost(request, env);\n  if (route === "initial-review") return bcInitialReview(request, env, auth);\n  if (route === "initial-review/dismiss") return bcDismissInitialReview(request, env, auth);\n  const db = await postsDb(env);\n  const body = request.method === "POST" ? safeParse(await request.text()) || {} : {};',
  1
);
replaceChecked('async function handleReview(request, url, env, ctx) {',
  readFileSync(new URL("./alert-queue-worker.js", import.meta.url), "utf8") + '\nasync function handleReview(request, url, env, ctx) {', 1);

// Patch only the generated review UI; keep the upstream source and its embedded HTML in sync.
const htmlLine = code.match(/^const REVIEW_HTML = (".*");$/m);
if (!htmlLine) throw new Error("Missing upstream embedded review HTML");
let html = JSON.parse(htmlLine[1]);
for (const [from, to] of [
  [
    "function sxRedraw() { const y = window.scrollY; drawSettings(); window.scrollTo(0, y); }\n",
    "function sxRedraw() {\n  const y = window.scrollY;\n  const opened = [...document.querySelectorAll(\"details.sxg\")].map(d => d.open);\n  drawSettings();\n  document.querySelectorAll(\"details.sxg\").forEach((d,i) => { if (opened[i] !== undefined) d.open = opened[i]; });\n  window.scrollTo(0, y);\n}\nfunction sxExpandAll(open) {\n  for (const g of state.sx.d.groups) state.sx.adv[g] = open;\n  drawSettings();\n  document.querySelectorAll(\"details.sxg\").forEach(d => { d.open = open; });\n}\nfunction sxExport() {\n  const d = state.sx.d;\n  const safe = (it) => ({key:it.key, group:it.group, source:it.source, locked:it.locked, ...(it.type === \"secret\" ? {configured:!!it.set} : [\"enum\",\"int\",\"counties\",\"wxcounties\"].includes(it.type) ? {value:it.value ?? it.def ?? null} : {configured:!!it.value})});\n  const data = {exported_at:new Date().toISOString(), panel_off:d.panel_off, encryption:d.encryption, settings:[...d.items,...d.pages].map(safe), cloudflare_only:d.cloudflare_only.map(x=>({key:x.key,configured:!!x.set}))};\n  const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:\"application/json\"}));\n  const a = document.createElement(\"a\"); a.href=url; a.download=\"bc-scribe-settings.json\"; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);\n}\n"
  ],
  [
    "  $(\"#main\").innerHTML = top.join(\"\") + `\n",
    "  $(\"#main\").innerHTML = top.join(\"\") + `<div class=\"row\" style=\"flex-wrap:wrap\"><button class=\"btn\" type=\"button\" onclick=\"sxExpandAll(true)\">Expand all</button><button class=\"btn\" type=\"button\" onclick=\"sxExpandAll(false)\">Collapse all</button><button class=\"btn\" type=\"button\" onclick=\"sxExport()\">Export settings (redacted)</button></div>\n"
  ],
  [
    "(ro ? \"\" : `<button class=\"btn\" type=\"button\" onclick=\"addPage()\">Add a Page</button>`)",
    "(ro || sxItem(\"FB_PAGE_COUNTIES\").locked ? \"\" : `<button class=\"btn\" type=\"button\" onclick=\"addPage()\">Add a Page</button>`)"
  ]
]) {
  if (html.split(from).length !== 2) throw new Error("Upstream review HTML compatibility check failed");
  html = html.replace(from, () => to);
}
for (const [from,to] of [
  ['const TABS = [["draft", "Drafts"],', 'const TABS = [["initial-review", "Initial Dispatch"], ["draft", "Drafts"], ["alerts", "Alerts"], ["ai-cost", "AI Costs"],'],
  ['let state = { tab: "draft", list: null, post: null };', 'let state = { tab: "initial-review", list: null, post: null };'],
  ['    if (state.tab === "logs") return await showLogs();', '    if (state.tab === "alerts") return await showAlerts();\n    if (state.tab === "ai-cost") return await showAiCost();\n    if (state.tab === "initial-review") return await showInitialReview();\n    if (state.tab === "logs") return await showLogs();'],
  ['["fixes", "radios", "settings"].includes(state.tab)', '["fixes", "radios", "settings", "alerts", "ai-cost", "initial-review"].includes(state.tab)'],
  ['async function showLogs(quiet) {', readFileSync(new URL("./alert-queue-review.js", import.meta.url), "utf8") + '\nasync function showLogs(quiet) {']
]) {
  if (html.split(from).length !== 2) throw new Error("Alert queue UI compatibility check failed");
  html = html.replace(from, () => to);
}
code = code.replace(htmlLine[0], () => "const REVIEW_HTML = " + JSON.stringify(html) + ";");
writeFileSync(new URL("review.html", directory), html, "utf8");
writeFileSync(new URL("initial-references.mjs", directory), "export const initialReferences = " + JSON.stringify(initialReferences) + ";\n", "utf8");
writeFileSync(output, code, "utf8");

console.log("BC Scribe Worker generated successfully.");
console.log("Upstream source remains unchanged.");