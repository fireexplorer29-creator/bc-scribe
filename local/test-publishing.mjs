import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const temp = mkdtempSync(join(tmpdir(), "bc-publishing-"));
try {
  copyFileSync(new URL("./generated/worker.mjs", import.meta.url), join(temp, "worker.mjs"));
  // Reuse upstream's SQLite, KV, and publisher mocks with BC-specific cases.
  const fixture = readFileSync(new URL("../tests/mapfill.mjs", import.meta.url), "utf8");
  const end = fixture.indexOf("for (const [h, want] of cases)");
  if (end < 0) throw new Error("Missing upstream mapfill test fixture");
  const helpers = fixture.slice(0, end)
    .replace('fb.push(u.pathname + " " + String(init.body || ""));', 'if (init.method === "POST") fb.push(u.pathname + " " + String(init.body || ""));')
    .replace('const env = { DB, SEEN,', 'const env = { DB, SEEN, COVERAGE_COUNTIES: "Brazoria County, TX", AUTO_POST_COUNTIES: "Brazoria County, TX", CATEGORY_CRASH_INJURY: "auto",');
  const gateTests = readFileSync(new URL("./test-classification-gate.mjs", import.meta.url), "utf8");
  writeFileSync(join(temp, "incident.mjs"), helpers +
    '\nconst st = id => sq.prepare("SELECT state FROM posts WHERE id = ?").get(id).state;\n' + gateTests);
  const nws = readFileSync(new URL("../tests/nws.mjs", import.meta.url), "utf8");
  const liveAssertion = nws.indexOf('assert.equal(p1.state, "published")');
  if (liveAssertion < 0) throw new Error("Missing upstream weather publishing fixture");
  writeFileSync(join(temp, "weather.mjs"), nws.slice(0, liveAssertion) +
    'assert.equal(p1.state, "draft");\nassert.equal(published.length, 0);\n');
  for (const file of ["incident.mjs", "weather.mjs"]) {
    const run = spawnSync(process.execPath, [join(temp, file)], { stdio: "inherit" });
    if (run.status !== 0) {
      process.exitCode = run.status ?? 1;
      break;
    }
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
