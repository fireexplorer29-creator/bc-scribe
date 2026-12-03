// House-style tidy of bot-written post text (tidyPostText in worker.js): times, "&", route dashes,
// street abbreviations, "block of", spacing. Lines already in the post are left exactly as they are.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const w = readFileSync(new URL("../worker/worker.js", import.meta.url), "utf8");
const src = w.slice(w.indexOf("const TIDY_SUFFIX"), w.indexOf("function cleanImage(img)"));
const { tidyLine, tidyPostText } = new Function(src + "; return { tidyLine, tidyPostText };")();

const cases = [
  ["UPDATE 6:21PM: A second crash was reported.", "UPDATE 6:21 PM: A second crash was reported."],
  ["UPDATE 6:21 pm: Crews cleared.", "UPDATE 6:21 PM: Crews cleared."],
  ["🚗 Vehicle Crash · State Route 2565 & Madison St · Louisa, Lawrence County, KY · Nov 30, 2026, 6:33 PM",
   "🚗 Vehicle Crash · State Route 2565 and Madison Street · Louisa, Lawrence County, KY · Nov 30, 2026, 6:33 PM"],
  ["🚗 Vehicle Crash · US-60 at Kirby Road · Milton, Cabell County, WV · Dec 2, 2026, 3:53 PM",
   "🚗 Vehicle Crash · US 60 at Kirby Road · Milton, Cabell County, WV · Dec 2, 2026, 3:53 PM"],
  ["🚗 Vehicle Crash · 800 block N Carol Malone Blvd · Grayson, Carter County, KY · Dec 2, 2026, 5:14 PM",
   "🚗 Vehicle Crash · 800 block of North Carol Malone Boulevard · Grayson, Carter County, KY · Dec 2, 2026, 5:14 PM"],
  ["Crews are on Main St. The road is closed.", "Crews are on Main Street. The road is closed."],
  ["The crash is on Main St.", "The crash is on Main Street."],
  ["Units went to 5th Ave, near the school.", "Units went to 5th Avenue, near the school."],
  ["Crews  report no injuries .", "Crews report no injuries."],
];
for (const [a, b] of cases) assert.equal(tidyLine(a), b, a);
// Left alone: I-64 dashes, Saint names, Dr before a name, the footer link line.
for (const keep of ["Olive Hill FD is responding on I-64 westbound.", "Crews responded to St Albans.", "A unit met Dr Jones Road crews.",
  "🎧 Listen to live scanner traffic & more ➜ scanner.example.network", "Pikeville FD/EMS is responding."]) assert.equal(tidyLine(keep), keep);
// Lines already in the post (owner edits) stay as typed; only new or changed lines are tidied.
const cur = "🚗 Vehicle Crash · Oak St & 20th St · Kenova, Wayne County, WV · Dec 2, 2026, 3:51 PM\n\nKenova FD is responding.";
const next = cur + "\n\nUPDATE 3:59PM: EMS is checking a driver on Oak St.";
assert.equal(tidyPostText(next, cur), cur + "\n\nUPDATE 3:59 PM: EMS is checking a driver on Oak Street.");
console.log("tidy ok");
