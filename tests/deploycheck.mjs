// tools/check_deploy.mjs: the core example config (placeholders) must fail; a filled copy must pass;
// a filled copy without keep_vars or without the cron must fail.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const check = (cfg) => spawnSync(process.execPath, [join(root, "tools", "check_deploy.mjs"), cfg], { encoding: "utf8" });
const fail = (msg) => { console.log("TEST FAILED: " + msg); process.exit(1); };

const example = join(root, "worker", "wrangler.toml");
if (check(example).status === 0) fail("example config with placeholders passed");

const dir = mkdtempSync(join(tmpdir(), "scribe-deploy-"));
const filled = readFileSync(example, "utf8").replace(/\r\n/g, "\n")
  .replace(/^main = .*$/m, `main = "${join(root, "worker", "worker.js").replace(/\\/g, "/")}"`)
  .replace("<your-d1-database-id>", "0123abcd-0123-4567-89ab-0123456789ab")
  .replace("<your-kv-namespace-id>", "0123456789abcdef0123456789abcdef")
  .replace(/^\[vars\][\s\S]*$/m, "")
  .replace(/^compatibility_date = .*$/m, (l) => l + "\nkeep_vars = true")
  .replace(/^(keep_vars = true\n)(?:[\s\S]*?^keep_vars = true\n)/m, "$1"); // the example may already have it
const write = (name, text) => { const p = join(dir, name); writeFileSync(p, text); return p; };

const ok = check(write("ok.toml", filled));
if (ok.status !== 0) fail("filled config failed:\n" + ok.stderr);
if (check(write("novars.toml", filled.replace(/^keep_vars = true$/m, ""))).status === 0) fail("no keep_vars and no [vars] passed");
if (check(write("nocron.toml", filled.replace('crons = ["* * * * *"]', "crons = []"))).status === 0) fail("missing cron passed");
if (check(write("nokv.toml", filled.replace(/\[\[kv_namespaces\]\][\s\S]*?id = "[^"]*"/, ""))).status === 0) fail("missing SEEN passed");
console.log("deploycheck ok");
