import {
  cpSync,
  readFileSync,
  writeFileSync,
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
const temporary = mkdtempSync(join(tmpdir(), "bc-scribe-test-"));

let exitCode = 1;

try {
  cpSync(
    join(root, "tests"),
    join(temporary, "tests"),
    { recursive: true }
  );

  copyFileSync(join(root, "local/test-settings-endpoints.mjs"), join(temporary, "tests/settings.mjs"));

  // Existing upstream publishing fixtures now need an explicit normal category.
  // Keep the original upstream tests intact; customize only their temporary copies.
  for (const [name, category] of [["posts", "structure_fire"], ["security", "crash_injury"], ["mapfill", "crash_injury"]]) {
    const path = join(temporary, "tests", name + ".mjs");
    const source = readFileSync(path, "utf8");
    let updated = source.replace(/const (env|base) = \{ DB, SEEN,/, (_, key) => `const ${key} = { DB, SEEN, CATEGORY_${category.toUpperCase()}: "auto",`).replaceAll('mcp("post_create", {', 'mcp("post_create", { category: "' + category + '",');
    if (source === updated) throw new Error("Missing upstream post_create fixtures: " + name);
    // Only the customized smoke suite uses BC-specific automatic publishing
    // fixtures; upstream tests and their generic map expectations stay intact.
    updated = updated.replace(/const (env|base) = \{ DB, SEEN,/, (_, key) => `const ${key} = { DB, SEEN, COVERAGE_COUNTIES: "Brazoria County, TX", AUTO_POST_COUNTIES: "Brazoria County, TX",`);
    if (name === "posts") {
      updated = updated.replaceAll("Structure Fire · X\\nY · Z", "Structure Fire · X · Brazoria County, TX · Dec 6, 2026, 10:00 AM")
        .replaceAll("Structure Fire · Q\\nY · Z", "Structure Fire · Q · Brazoria County, TX · Dec 6, 2026, 10:00 AM")
        .replaceAll("Vehicle Crash · Q\\n\\n", "Vehicle Crash · Q · Brazoria County, TX · Dec 6, 2026, 10:00 AM\\n\\n")
        .replaceAll("Vehicle Crash · R\\n\\n", "Vehicle Crash · R · Brazoria County, TX · Dec 6, 2026, 10:00 AM\\n\\n")
        .replaceAll("Shooting · Q\\n\\n", "Shooting · Q · Brazoria County, TX · Dec 6, 2026, 10:00 AM\\n\\n");
    }
    if (name === "security") {
      updated = updated.replace("Structure Fire · ${s}\\nMain Street · Nov 27, 2026, 3:00 AM", "Structure Fire · ${s} · Brazoria County, TX · Nov 27, 2026, 3:00 AM")
        .replaceAll('C("Ashland, Boyd County, KY"', 'C("Alvin, Brazoria County, TX"')
        .replace('AUTO_POST_COUNTIES: "Boyd County, KY; Scioto County, OH"', 'AUTO_POST_COUNTIES: "Brazoria County, TX"');
    }
    if (name === "mapfill") {
      updated = updated.replace(/text: cases\[(0|4)\]\[0\] \+ foot, auto_post_minutes/g, (_, i) => `text: cases[${i}][0].replace(/(?:Kellysville, Mercer County, WV|Westwood, Boyd County, KY)/, "Alvin, Brazoria County, TX") + foot, auto_post_minutes`);
    }
    writeFileSync(path, updated + (name === "mapfill" ? "\n" + readFileSync(join(root, "local/test-classification-gate.mjs"), "utf8") : ""));
  }

  const urgentPath = join(temporary, "tests/urgentrun.mjs");
  const urgent = readFileSync(urgentPath, "utf8")
    .replace('const env = { DB, SEEN,', 'const env = { DB, SEEN, COVERAGE_COUNTIES: "Brazoria County, TX", AUTO_POST_COUNTIES: "Brazoria County, TX", CATEGORY_STRUCTURE_FIRE: "auto", CATEGORY_CRASH_INJURY: "auto",')
    .replaceAll("Ashland, Boyd County, KY", "Alvin, Brazoria County, TX")
    .replace('const pf = await tool("post_create", {', 'const pf = await tool("post_create", { category: "structure_fire",')
    .replace('const pc = await tool("post_create", {', 'const pc = await tool("post_create", { category: "crash_injury",');
  writeFileSync(urgentPath, urgent);

  // The stock suite covers NWS publishing. BC keeps official alerts in review.
  const nwsPath = join(temporary, "tests/nws.mjs");
  const nws = readFileSync(nwsPath, "utf8");
  const liveAssertions = nws.indexOf('assert.equal(p1.state, "published")');
  if (liveAssertions < 0) throw new Error("Missing upstream NWS publishing fixture");
  writeFileSync(nwsPath, nws.slice(0, liveAssertions) + 'assert.equal(p1.state, "draft");\nassert.equal(published.length, 0);\n');

  // The upstream train unit test directly calls autoPostHold. Give its temporary
  // copy valid BC geography so it still exercises the original train safety rule.
  const trainPath = join(temporary, "tests/train.mjs");
  const trainSource = readFileSync(trainPath, "utf8");
  const trainUpdated = trainSource
    .replaceAll('autoPostHold({},', 'autoPostHold({ COVERAGE_COUNTIES: "Brazoria County, TX", AUTO_POST_COUNTIES: "Brazoria County, TX" },')
    .replaceAll("Kenova, Wayne County, WV\\n\\n", "Alvin, Brazoria County, TX · Dec 6, 2026, 10:00 AM\\n\\n")
    .replace("Vehicle Crash · Depot Road\\n\\n", "Vehicle Crash · Depot Road · Alvin, Brazoria County, TX · Dec 6, 2026, 10:00 AM\\n\\n");
  if (trainUpdated === trainSource) throw new Error("Missing upstream train fixtures");
  writeFileSync(trainPath, trainUpdated);

  mkdirSync(join(temporary, "worker"));

  copyFileSync(
    join(root, "local/generated/worker.mjs"),
    join(temporary, "worker/worker.js")
  );

  copyFileSync(
    join(root, "local/generated/review.html"),
    join(temporary, "worker/review.html")
  );
  cpSync(
    join(root, "imageworker/src"),
    join(temporary, "imageworker/src"),
    { recursive: true }
  );

  copyFileSync(
    join(root, "worker/wrangler.toml"),
    join(temporary, "worker/wrangler.toml")
  );

  copyFileSync(
    join(root, "imageworker/wrangler.toml"),
    join(temporary, "imageworker/wrangler.toml")
  );

  cpSync(
    join(root, "tools"),
    join(temporary, "tools"),
    { recursive: true }
  );
  console.log("Testing customized BC Scribe Worker...");

  const result = spawnSync(
    process.execPath,
    [join(temporary, "tests/run-all.mjs")],
    {
      cwd: temporary,
      stdio: "inherit"
    }
  );

  exitCode = result.status ?? 1;

} finally {
  rmSync(temporary, {
    recursive: true,
    force: true
  });
}

process.exitCode = exitCode;