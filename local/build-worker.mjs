import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";

import { addInitialDispatch } from "./build-initial-dispatch.mjs";
import { compileInitialReferences } from "./initial-reference-build.mjs";

const source = new URL("../worker/worker.js", import.meta.url);
const directory = new URL("./generated/", import.meta.url);
const output = new URL("worker.mjs", directory);

mkdirSync(directory, { recursive: true });
rmSync(output, { force: true });
const referencesOutput = new URL("initial-references.mjs", directory);
rmSync(referencesOutput, { force: true });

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
const saveFirstVersion = '    const note = String(a.note || "").trim().slice(0, 300);\n    await savePostVersion(db, r.id, 1,';
replaceChecked(saveFirstVersion, `    const category = [...BOT_CATEGORIES, ...BOT_SENSITIVE].includes(a.category) ? a.category : "unknown";
    await db.prepare("INSERT INTO bc_post_classification (post_id, category, post_version) VALUES (?1, ?2, 1)")
      .bind(r.id, category).run();
` + saveFirstVersion, 1);

const autoHoldSignature = 'function autoPostHold(env, text, image = null) {';
const draftHoldCall = 'autoPostHold(env, text, img)';
const dueHoldCall = 'autoPostHold(env, r.text, r.image)';
if (!code.includes('publishPost(env, r.id, "worker", r.version)') || !code.includes('AND version = ?4 RETURNING id')) {
  throw new Error("Upstream publishing must claim the version checked by cron");
}
// BC classification gate: preserve upstream caps, content and map safeguards.
replaceChecked(autoHoldSignature, `function bcCategoryHold(env, category) {
  if (!BOT_CATEGORIES.includes(category)) return "incident category requires owner approval";
  const legacy = category === "gas_leak" || category === "hazmat" ? env.CATEGORY_GAS_LEAK_HAZMAT : undefined;
  const setting = env["CATEGORY_" + category.toUpperCase()] ?? legacy;
  return setting === "auto" ? null : "category is not enabled for automatic publishing";
}
async function bcStoredCategoryHold(env, db, row) {
  const classification = await db.prepare("SELECT category, post_version FROM bc_post_classification WHERE post_id = ?1")
    .bind(row.id).first();
  if (!classification || classification.post_version !== row.version) return "missing or stale incident classification";
  return bcCategoryHold(env, classification.category);
}
` + autoHoldSignature, 1);
replaceChecked(`let held = scheduled ? ${draftHoldCall} : null;`, `let held = scheduled ? (bcCategoryHold(env, a.category) || ${draftHoldCall}) : null;`, 1);
replaceChecked(`const held = ${dueHoldCall} || mapHold(env, r.image);`, `const held = (await bcStoredCategoryHold(env, db, r)) || ${dueHoldCall} || mapHold(env, r.image);`, 1);
const publishClaim = "  // Claim it so two publishes can't race (cron + button).";
replaceChecked(publishClaim, `  if (by !== "owner") {
    if (by !== "worker" || cur.state !== "scheduled" || expectVersion == null) {
      throw new Error("automatic publication requires a versioned scheduled incident");
    }
    const held = String(env.AUTO_POST || "off").toLowerCase() !== "on" ? "AUTO_POST is off"
      : (await bcStoredCategoryHold(env, db, cur)) || autoPostHold(env, cur.text, cur.image) || mapHold(env, cur.image);
    if (held) {
      await changePost(env, cur.id, "worker", cur.version, { state: "draft", auto_post_at: null }, "held: " + held);
      throw new Error("auto-post held: " + held);
    }
  }
` + publishClaim, 1);

const mergePostFields = "    const next = { ...cur, ...fields };";
replaceChecked(mergePostFields, `    if (cur.state === "scheduled" && fields.text != null && fields.text !== cur.text) {
      fields = { ...fields, state: "draft", auto_post_at: null };
    }
` + mergePostFields, 1);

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

code = addInitialDispatch(code);
const references = compileInitialReferences(
  readFileSync(new URL("./channels.csv", import.meta.url), "utf8"),
  readFileSync(new URL("./listen_links.csv", import.meta.url), "utf8"),
);
writeFileSync(referencesOutput, "export const initialReferences = " + JSON.stringify(references) + ";\n");
writeFileSync(output, code);
console.log("Built BC Scribe Worker with publishing safeguards");
