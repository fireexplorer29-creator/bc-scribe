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
    const updated = source.replace(/const (env|base) = \{ DB, SEEN,/, (_, key) => `const ${key} = { DB, SEEN, CATEGORY_${category.toUpperCase()}: "auto",`).replaceAll('mcp("post_create", {', 'mcp("post_create", { category: "' + category + '",');
    if (source === updated) throw new Error("Missing upstream post_create fixtures: " + name);
    writeFileSync(path, updated + (name === "mapfill" ? "\n" + readFileSync(join(root, "local/test-classification-gate.mjs"), "utf8") : ""));
  }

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