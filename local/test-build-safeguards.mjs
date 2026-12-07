import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  copyFileSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "bc-build-test-"));

try {
  mkdirSync(join(temp, "local"));
  mkdirSync(join(temp, "worker"));

  // Copy the generator and its required local UI/Worker source fragments.
  for (const name of ["build-worker.mjs", "alert-queue-worker.js", "alert-queue-review.js", "initial-reference-build.mjs", "channels.csv", "listen_links.csv", "mode-transition-store.mjs", "mode-admission.mjs", "mode-held-intake.mjs", "mode-webhook-admission.mjs"]) {
    copyFileSync(join(root, "local", name), join(temp, "local", name));
  }

  copyFileSync(
    join(root, "worker/worker.js"),
    join(temp, "worker/worker.js")
  );

  const source = join(temp, "worker/worker.js");
  const output = join(temp, "local/generated/worker.mjs");
  const script = join(temp, "local/build-worker.mjs");

  const build = () => spawnSync(
    process.execPath,
    [script],
    { cwd: temp, encoding: "utf8" }
  );

  const first = build();
  assert.equal(first.status, 0, first.stderr);
  assert.ok(existsSync(output));
  console.log("PASS: Compatible upstream builds successfully");

  const original = readFileSync(source, "utf8");
  const changed = original.replace(
    "function localTime(ms)",
    "function localTime(timestamp)"
  );

  assert.notEqual(changed, original);
  writeFileSync(source, changed, "utf8");

  const failed = build();

  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Upstream compatibility check failed/);
  console.log("PASS: Incompatible upstream change rejected");

  assert.ok(!existsSync(output));
  console.log("PASS: Stale generated Worker removed");

  writeFileSync(source, original, "utf8");

  const recovered = build();
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.ok(existsSync(output));
  console.log("PASS: Build recovers after source restoration");

  console.log("All build safeguard tests passed.");

} finally {
  rmSync(temp, { recursive: true, force: true });
}