import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const code = readFileSync(new URL("./generated/worker.mjs", import.meta.url), "utf8");
const start = code.indexOf("function settingsLocked(env)");
const end = code.indexOf("async function panelRows", start);
assert.ok(start >= 0 && end > start);
const keys = ["IMAGE_MAP", "IMAGE_SHAPE", "IMAGES", "STORM_MODE", "STORM_ROUNDUP",
  "STORM_THRESHOLD", "STORM_END_HOURS", "ROAD_BLOCK_POST", "AUTO_POST",
  "COVERAGE_COUNTIES", "TLR_HOST", "TLR_API_KEY", "POLL", "POLL_TALKGROUPS",
  "CLAUDE_FIRE_URL", "TIMEZONE", "PUBLISHER", "FUTURE_SETTING"];
keys.push("CATEGORY_MEDICAL");
const ctx = vm.createContext({ SETTINGS: keys.map(key => ({key})), CLOUDFLARE_ONLY: ["MCP_SECRET"] });
vm.runInContext(code.slice(start, end), ctx);
for (const key of keys.slice(0, 9)) assert.equal(ctx.panelAllowed({}, key), true, key);
for (const key of [...keys.slice(9).filter(key => key !== "CATEGORY_MEDICAL"), "FB_PAGE_2_TOKEN", "MCP_SECRET", "AI_BUDGET_SECRET"])
  assert.equal(ctx.panelAllowed({}, key), false, key);
assert.equal(ctx.panelAllowed({SETTINGS_LOCK: " images "}, "IMAGES"), false);
assert.equal(ctx.panelAllowed({}, "CATEGORY_MEDICAL"), true);
assert.equal(ctx.panelAllowed({SETTINGS_LOCK: "AUTO_POST"}, "AUTO_POST"), false);
assert.ok(code.includes("if (!panelAllowed(env, r.key)) continue;"));
assert.ok(code.includes("if (!panelAllowed(env, key)) throw new Error"));
console.log("Worker settings policy checks passed");
