// Run by test-publishing.mjs with upstream’s mocked network and database.
env.AUTO_POST_MAX_PER_HOUR = "100";
env.AUTO_POST_MAX_PER_DAY = "100";
const bcText = cases[0][0].replace("Kellysville, Mercer County, WV", "Alvin, Brazoria County, TX") + foot;
const bcCron = () => new Promise((resolve, reject) => {
  const q = []; W.scheduled({}, { ...env, POLL: "off" }, { waitUntil: p => q.push(p) });
  Promise.all(q).then(resolve, reject);
});
const bcRow = id => sq.prepare("SELECT * FROM posts WHERE id=?").get(id);
const bcBefore = fb.filter(x => x.includes("/feed") || (x.includes("/photos") && !x.includes("published=false"))).length;
for (const category of ["medical", "domestic", "overdose", "mental_health", "death_investigation", "runaway", "unknown", "invalid", undefined]) {
  const p = await mcp("post_create", { text: bcText, category, auto_post_minutes: 5 });
  assert.equal(p.state, "draft", String(category));
  assert.equal(bcRow(p.id).auto_post_at, null);
  // Even an old or externally scheduled row must be held.
  sq.prepare("UPDATE posts SET state='scheduled',auto_post_at=0 WHERE id=?").run(p.id);
  await bcCron();
  assert.equal(st(p.id), "draft", String(category));
  assert.equal(bcRow(p.id).auto_post_at, null);
}
const legacy = await mcp("post_create", { text: bcText, category:"crash_injury", auto_post_minutes:5 });
assert.equal(legacy.state,"scheduled");
sq.prepare("DELETE FROM bc_post_classification WHERE post_id=?").run(legacy.id);
sq.prepare("UPDATE posts SET auto_post_at=0 WHERE id=?").run(legacy.id);
await bcCron();
assert.equal(st(legacy.id),"draft");
const stale = await mcp("post_create", { text:bcText, category:"crash_injury", auto_post_minutes:5 });
sq.prepare("UPDATE posts SET version=version+1,auto_post_at=0 WHERE id=?").run(stale.id);
await bcCron();
assert.equal(st(stale.id),"draft");
const edited = await mcp("post_create", { text:bcText, category:"crash_injury", auto_post_minutes:5 });
const edit = await mcp("post_update", {id:edited.id,version:edited.version,text:bcText+"\nUPDATE: Crews on scene."});
assert.equal(edit.state,"draft");
assert.equal(bcRow(edited.id).auto_post_at,null);
assert.equal(fb.filter(x=>x.includes("/photos")||x.includes("/feed")).length,bcBefore);
const manual = await mcp("post_create",{text:bcText,category:"medical",auto_post_minutes:5});
const response = await W.fetch(new Request("https://x/review/api/publish",{method:"POST",headers:{Cookie:"scribe_review=rt","X-Scribe":"1","Content-Type":"application/json"},body:JSON.stringify({id:manual.id,version:manual.version})}),env,{});
assert.equal(response.status,200,await response.text());
assert.equal(st(manual.id),"published");
for (const mode of ["post","dry","skip",undefined]) {
  env.CATEGORY_CRASH_INJURY = mode;
  const held = await mcp("post_create",{text:bcText,category:"crash_injury",auto_post_minutes:5});
  assert.equal(held.state,"draft",String(mode));
}
env.CATEGORY_CRASH_INJURY = "auto";
const changed = await mcp("post_create",{text:bcText,category:"crash_injury",auto_post_minutes:5});
env.CATEGORY_CRASH_INJURY = "post";
sq.prepare("UPDATE posts SET auto_post_at=0 WHERE id=?").run(changed.id);
await bcCron();
assert.equal(st(changed.id),"draft");
env.CATEGORY_CRASH_INJURY = "auto";
const normal = await mcp("post_create",{text:bcText,category:"crash_injury",auto_post_minutes:5});
assert.equal(normal.state,"scheduled");
sq.prepare("UPDATE posts SET auto_post_at=0 WHERE id=?").run(normal.id);
const beforeConcurrent = fb.filter(x => x.includes("/feed") || (x.includes("/photos") && !x.includes("published=false"))).length;
await Promise.all([bcCron(), bcCron()]);
assert.equal(st(normal.id), "published");
assert.equal(fb.filter(x => x.includes("/feed") || (x.includes("/photos") && !x.includes("published=false"))).length, beforeConcurrent + 1);

const switchedOff = await mcp("post_create", { text: bcText, category: "crash_injury", auto_post_minutes: 5 });
assert.equal(switchedOff.state, "scheduled");
env.AUTO_POST = "off";
sq.prepare("UPDATE posts SET auto_post_at=0 WHERE id=?").run(switchedOff.id);
await bcCron();
assert.equal(st(switchedOff.id), "draft");
env.AUTO_POST = "on";

const unsafeImage = await mcp("post_create", {
  text: bcText,
  category: "crash_injury",
  auto_post_minutes: 5,
  image: { l1: "VEHICLE CRASH", l2: "visit example.com", mode: "pin", lat: "29.4", lon: "-95.2" },
});
assert.equal(unsafeImage.state, "draft");
assert.match(unsafeImage.held, /map image text/);
// Missing/mismatched config and a county name in the wrong header field fail closed.
for (const [key, value] of [["COVERAGE_COUNTIES", undefined], ["AUTO_POST_COUNTIES", undefined], ["AUTO_POST_COUNTIES", "Brazoria County, TX; Harris County, TX"]]) {
  const prior = env[key]; env[key] = value;
  const held = await mcp("post_create", {text:bcText,category:"crash_injury",auto_post_minutes:5});
  assert.equal(held.state,"draft");
  assert.match(held.held,/Brazoria County publishing limits/);
  env[key] = prior;
}
for (const header of [
  "🚗 Vehicle Crash · Harris County, TX · Dec 6, 2026, 10:00 AM",
  "🚗 Vehicle Crash · Brazoria County, TX · Harris County, TX · Dec 6, 2026, 10:00 AM",
  "🚗 Vehicle Crash · Harris County, TX · Brazoria County, TX · Dec 6, 2026, 10:00 AM",
  "🚗 Vehicle Crash · Brazoria County, TX and Harris County, TX · Dec 6, 2026, 10:00 AM",
  "🚗 Vehicle Crash · Brazoria County, TX",
  "🚗 Vehicle Crash · Alvin, Brazoria County, TX · unknown date"
]) {
  const held = await mcp("post_create", {text:header+foot,category:"crash_injury",auto_post_minutes:5});
  assert.equal(held.state,"draft",header);
  assert.equal(bcRow(held.id).auto_post_at,null);
}
const countyQueued = await mcp("post_create", {text:bcText,category:"crash_injury",auto_post_minutes:5});
assert.equal(countyQueued.state,"scheduled");
sq.prepare("UPDATE posts SET auto_post_at=0 WHERE id=?").run(countyQueued.id);
env.COVERAGE_COUNTIES = "";
await bcCron();
assert.equal(st(countyQueued.id),"draft");
env.COVERAGE_COUNTIES = "Brazoria County, TX";
console.log("BC classification, county scheduling, queue and manual approval gates passed");

// Split categories accept the old setting as a default, while old incident rows stay held.
env.CATEGORY_GAS_LEAK_HAZMAT = "auto";
env.CATEGORY_HAZMAT = "post";
for (const [category, state] of [["gas_leak", "scheduled"], ["hazmat", "draft"], ["gas_leak_hazmat", "draft"]]) {
  const post = await mcp("post_create", { text: bcText, category, auto_post_minutes: 5 });
  assert.equal(post.state, state, category);
}
