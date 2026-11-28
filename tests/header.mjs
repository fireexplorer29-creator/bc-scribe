// Header shapes: one line "type · location · place · date" (current) and two lines (older posts).
// Checks the review page's parseHead/buildHead round-trip and the Worker's ongoing-incident test.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const html = readFileSync(new URL("../worker/review.html", import.meta.url), "utf8");
const helpers = html.slice(html.indexOf("const HEAD_DATE"), html.indexOf("const pubName"));
const { parseHead, buildHead } = new Function(helpers + "; return { parseHead, buildHead };")();
const w = readFileSync(new URL("../worker/worker.js", import.meta.url), "utf8");
const consts = w.slice(w.indexOf("const INCIDENT_START"), w.indexOf("function isOngoingText"));
let fn = w.slice(w.indexOf("function isOngoingText")); fn = fn.slice(0, fn.indexOf("\n}\n") + 3);
const isOngoingText = new Function(consts + fn + "; return isOngoingText;")();

const one = "🔥 Structure Fire · 1200 block of Winchester Avenue · Ashland, Boyd County, KY · Nov 28, 2026, 2:00 PM";
const two = "🔥 Structure Fire · Ashland, Boyd County, KY\n1200 block of Winchester Avenue · Nov 28, 2026, 2:00 PM";
const noloc = "🚗 Vehicle Crash · Pike County, KY · Nov 28, 2026, 7:22 AM";
for (const head of [one, two, noloc]) {
  const h = parseHead(head + "\n\nSummary.");
  assert.equal(buildHead(h).join("\n"), head);
}
assert.equal(parseHead(one).loc, "1200 block of Winchester Avenue");
assert.equal(parseHead(two).place, "Ashland, Boyd County, KY");
assert.equal(parseHead(noloc).loc, "");
assert.equal(isOngoingText(one + "\n\nAshland FD is responding."), true);
assert.equal(isOngoingText(one + "\n\nAshland FD responded."), false);
assert.equal(isOngoingText(two + "\n\nAshland FD responded."), false);
assert.equal(isOngoingText(two + "\n\nAshland FD is responding."), true);
console.log("header ok");
