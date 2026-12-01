// Pre-deploy check for the main Worker. Cloudflare Workers Builds runs it as the build command,
// before `npx wrangler deploy`, so a config that would unhook D1/KV or wipe settings never deploys.
//   node tools/check_deploy.mjs [path/to/wrangler.toml]     (default local/wrangler.toml)
// Fails (exit 1) when:
//   - a line still holds a <placeholder>, or name / main / compatibility_date is missing
//   - main does not exist, or its REVIEW_HTML is not the current worker/review.html (run tools/build_worker.py)
//   - the D1 binding (DB or WAKELOCK) or the KV binding SEEN is missing or has no real id
//   - the every-minute cron is missing (poller, wakes and auto-posts run on it)
//   - keep_vars is not true and there is no [vars] table (the deploy would delete the dashboard's Text variables)
// No dependencies: it reads the few TOML shapes wrangler.toml uses here.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const cfgPath = resolve(process.argv[2] || "local/wrangler.toml");
const problems = [];
const notes = [];
if (!existsSync(cfgPath)) {
  console.error(`check_deploy: ${cfgPath} not found`);
  process.exit(1);
}
const raw = readFileSync(cfgPath, "utf8");
const lines = raw.split(/\r?\n/).map((l) => l.replace(/\s+#.*$/, "").replace(/^\s*#.*$/, ""));

// Sections: top-level keys, [table] and [[array.of.tables]].
const top = {};
const tables = {}; // name -> object
const arrays = {}; // name -> [objects]
let cur = top;
for (const [i, line] of lines.entries()) {
  const t = line.trim();
  if (!t) continue;
  if (/<[^<>]*>/.test(t)) problems.push(`line ${i + 1} still has a placeholder: ${t}`);
  let m;
  if ((m = t.match(/^\[\[\s*([\w.]+)\s*\]\]$/))) {
    (arrays[m[1]] ||= []).push((cur = {}));
  } else if ((m = t.match(/^\[\s*([\w.]+)\s*\]$/))) {
    cur = tables[m[1]] ||= {};
  } else if ((m = t.match(/^([\w-]+)\s*=\s*(.+)$/))) {
    let v = m[2].trim();
    if (/^".*"$/.test(v)) v = v.slice(1, -1);
    else if (v === "true" || v === "false") v = v === "true";
    else if (/^\[.*\]$/.test(v)) v = [...v.matchAll(/"([^"]*)"/g)].map((x) => x[1]);
    cur[m[1]] = v;
  }
}

for (const k of ["name", "main", "compatibility_date"]) if (!top[k]) problems.push(`missing ${k}`);

const realId = (v) => typeof v === "string" && /^[0-9a-f-]{20,}$/i.test(v);
const d1 = (arrays.d1_databases || []).filter((d) => d.binding === "DB" || d.binding === "WAKELOCK");
if (!d1.length) problems.push("no D1 binding named DB (or WAKELOCK)");
for (const d of d1) if (!realId(d.database_id)) problems.push(`D1 ${d.binding}: database_id is not a real id`);
const kv = (arrays.kv_namespaces || []).find((k) => k.binding === "SEEN");
if (!kv) problems.push("no KV binding named SEEN");
else if (!realId(kv.id)) problems.push("KV SEEN: id is not a real id");
for (const s of arrays.services || []) if (!s.binding || !s.service) problems.push("a [[services]] entry needs binding and service");

const crons = (tables.triggers && tables.triggers.crons) || [];
if (!crons.includes("* * * * *")) problems.push('[triggers] crons must include "* * * * *"');

if (top.keep_vars !== true && !tables.vars)
  problems.push("set keep_vars = true (or list every Text variable under [vars]): otherwise the deploy deletes the dashboard's variables");
if (top.keep_vars === true && tables.vars)
  notes.push(`[vars] in the config override the dashboard's values for: ${Object.keys(tables.vars).join(", ")}`);

if (top.main) {
  const mainPath = resolve(dirname(cfgPath), top.main);
  if (!existsSync(mainPath)) problems.push(`main ${top.main} not found (${mainPath})`);
  else {
    const js = readFileSync(mainPath, "utf8");
    const htmlPath = resolve(dirname(mainPath), "review.html");
    const m = js.match(/^const REVIEW_HTML = (".*");$/m);
    if (existsSync(htmlPath) && m) {
      let inlined = null;
      try { inlined = JSON.parse(m[1]); } catch { problems.push("REVIEW_HTML in worker.js is not a plain string"); }
      const html = readFileSync(htmlPath, "utf8");
      if (inlined !== null && inlined.replace(/\r\n/g, "\n") !== html.replace(/\r\n/g, "\n"))
        problems.push("worker.js has an old copy of review.html: run python tools/build_worker.py and commit");
    }
  }
}

for (const n of notes) console.log(`note: ${n}`);
if (problems.length) {
  console.error(`check_deploy: ${cfgPath} is not ready to deploy:`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`check_deploy: ${top.name} ok (${d1.map((d) => d.binding).join("+")}, SEEN, ${crons.length} cron, keep_vars=${top.keep_vars === true})`);
