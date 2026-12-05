import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";

const source = new URL("../worker/worker.js", import.meta.url);
const directory = new URL("./generated/", import.meta.url);
const output = new URL("./generated/worker.mjs", import.meta.url);

mkdirSync(directory, { recursive: true });
rmSync(output, { force: true });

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

// Evaluate the original transcript before replacing it with a diagnostic string.
replaceChecked(
  '  const webhookJunk = junkReason(alert.transcription);\n  if (webhookJunk) alert.transcription = `(tones were sent, but the transcript was unreadable: ${webhookJunk})`;\n  const hasText = String(alert.transcription || "").trim().length > 0;',
  '  const hasText = String(alert.transcription || "").trim().length > 0;\n  const webhookJunk = junkReason(alert.transcription);\n  if (webhookJunk) alert.transcription = `(tones were sent, but the transcript was unreadable: ${webhookJunk})`;',
  1
);

// Recover only untouched alerts, retaining their original metadata and size limit.
replaceChecked(
  '    const junk = junkReason(r.transcript);\n    if (junk && !pending) continue;',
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
    if (junk && !pending) continue;`,
  1
);

// Restrict dashboard overrides to explicitly approved presentation and bot settings.
// Apply the same lock set to the UI, writes, and effective environment.
replaceChecked(
  'function settingsLocked(env) { return new Set(String(env.SETTINGS_LOCK || "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean)); }',
  `function settingsLocked(env) {
  const allowed = new Set(["AUTO_POST", "IMAGE_MAP", "IMAGE_SHAPE", "IMAGES", "STORM_MODE", "STORM_ROUNDUP", "STORM_THRESHOLD", "STORM_END_HOURS", "ROAD_BLOCK_POST"]);
  const locked = new Set(String(env.SETTINGS_LOCK || "").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean));
  for (const key of ["MEDICAL", "DOMESTIC", "OVERDOSE", "MENTAL_HEALTH", "DEATH_INVESTIGATION", "RUNAWAY"]) allowed.add("CATEGORY_" + key);
  for (const def of SETTINGS) if (!allowed.has(def.key)) locked.add(def.key);
  return locked;
}`,
  1
);
replaceChecked(
  'function panelAllowed(env, key) { return !CLOUDFLARE_ONLY.includes(key) && !!settingDef(key) && !settingsLocked(env).has(key); }',
  'function panelAllowed(env, key) { return SETTINGS.some((def) => def.key === key) && !CLOUDFLARE_ONLY.includes(key) && !settingsLocked(env).has(key); }',
  1
);

replaceChecked(
  'if (settingsLocked(env).has(key)) throw new Error(`${key} is locked by SETTINGS_LOCK in Cloudflare`);',
  'if (!panelAllowed(env, key)) throw new Error(`${key} is locked by BC Scribe settings policy`);',
  1
);

// Fail closed pending persistent classification.
replaceChecked("    let scheduled = Number.isFinite(mins) && mins > 0;", "    let scheduled = false; // BC: unclassified posts require owner approval", 1);
replaceChecked("  // Claim it so two publishes can't race (cron + button).", "  if (by !== \"owner\") throw new Error(\"BC Scribe requires owner approval until classification is verified\");\n  // Claim it so two publishes can't race (cron + button).", 1);

replaceChecked("const held = autoPostHold(env, r.text) || mapHold(env, r.image);", "const held = \"BC Scribe requires owner approval until classification is verified\";", 1);

// Store model-reported classification separately; it is not publishing authorization.
replaceChecked("  await postsSchemaReady;\n  return db;", "  await postsSchemaReady;\n  await db.prepare(\"CREATE TABLE IF NOT EXISTS bc_post_classification (post_id INTEGER PRIMARY KEY, category TEXT NOT NULL, post_version INTEGER NOT NULL)\").run();\n  return db;", 1);
replaceChecked("text: { type: \"string\" }, incident_id: { type: \"integer\" }, auto_post_minutes: { type: \"integer\" },", "text: { type: \"string\" }, incident_id: { type: \"integer\" }, auto_post_minutes: { type: \"integer\" }, category: { type: \"string\", description: \"Incident category from LOCALRULES; unknown if uncertain. Does not authorize publishing.\" },", 1);
replaceChecked("    const note = String(a.note || \"\").trim().slice(0, 300);\n    await savePostVersion(db, r.id, 1,", "    const category = typeof a.category === \"string\" && /^(structure_fire|vehicle_fire|brush_fire|outdoor_burn|smoke_investigation|gas_leak_hazmat|wires_trees_down|transformer_arcing|crash_injury|crash_fire_ems|crash_law_only|rescue|missing_search|fight_disturbance|burglary_breakin|robbery|shooting_stabbing|weapons_complaint|pursuit|road_closure|public_alert|airport_alert|train_collision|landing_zone|medical|domestic|overdose|mental_health|death_investigation|runaway)$/.test(a.category) ? a.category : \"unknown\";\n    await db.prepare(\"INSERT INTO bc_post_classification (post_id, category, post_version) VALUES (?1, ?2, 1)\").bind(r.id, category).run();\n    const note = String(a.note || \"\").trim().slice(0, 300);\n    await savePostVersion(db, r.id, 1,", 1);

// Never carry a scheduled state across a bot edit.
replaceChecked("      row = await changePost(env, cur.id, \"bot\", a.version, fields, a.note);", "      // A changed draft requires fresh owner review; old classification is version-bound.\n      fields.state = \"draft\";\n      fields.auto_post_at = null;\n      row = await changePost(env, cur.id, \"bot\", a.version, fields, a.note);", 1);
replaceChecked("  // Claim it so two publishes can\u0027t race (cron + button).", "  // Claim it so two publishes can\u0027t race (cron + button).", 1);

writeFileSync(output, code, "utf8");

console.log("BC Scribe Worker generated successfully.");
console.log("Upstream source remains unchanged.");