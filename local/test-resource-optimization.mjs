import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

const dir = mkdtempSync(join(tmpdir(), "bc-resource-"));
try {
  const path = join(dir, "worker.mjs");
  writeFileSync(path, readFileSync(new URL("./generated/worker.mjs", import.meta.url), "utf8") +
    "\nexport { weatherCheck, notifyRunlogs };\n");
  const { weatherCheck, notifyRunlogs } = await import(pathToFileURL(path));
  const sql = new DatabaseSync(":memory:");
  function stmt(q, args = []) {
    return { q, args, bind: (...a) => stmt(q, a),
      async run() { sql.prepare(q).run(...args); return {}; },
      async all() { return { results: sql.prepare(q).all(...args) }; } };
  }
  const DB = { prepare: stmt, async batch(stmts) { for (const s of stmts) await s.run(); return []; } };
  const kv = new Map();
  const writes = [];
  const reads = [];
  const SEEN = { async get(k) { reads.push(k); return kv.get(k) ?? null; },
    async put(k,v) { writes.push(k); kv.set(k,String(v)); } };
  let features = [], checks = 0, notices = 0;
  globalThis.fetch = async (url) => {
    if (String(url).startsWith("https://api.weather.gov/")) {
      checks++; return Response.json({ features });
    }
    if (String(url) === "https://discord.example/log") { notices++; return new Response(null,{status:204}); }
    throw new Error("Unexpected network request");
  };
  const env = { DB, SEEN, WX_COUNTIES: "TXC039=Brazoria County, TX", TIMEZONE: "America/Chicago" };
  async function weather() { kv.set("wx:at","0"); writes.length = 0; await weatherCheck(env); }
  await weather();
  assert.equal(kv.get("wx:latest"),"none");
  assert.deepEqual(writes,["wx:at","wx:latest"]);
  await weather();
  assert.deepEqual(writes,["wx:at"]);
  features = [{properties:{event:"Tornado Warning", status:"Actual", messageType:"Alert", geocode:{UGC:["TXC039"]}}}];
  await weather();
  assert.match(kv.get("wx:latest"),/Tornado Warning/);
  assert.ok(writes.includes("wx:latest") && writes.includes("wx:sig"));
  assert.match(sql.prepare("SELECT text FROM notes WHERE key='weather'").get().text,/Tornado Warning/);
  await weather();
  assert.deepEqual(writes,["wx:at"]);
  features = [];
  await weather();
  assert.equal(kv.get("wx:latest"),"none");
  assert.match(sql.prepare("SELECT text FROM notes WHERE key='weather'").get().text,/No NWS watches/);
  assert.equal(checks,5);
  sql.prepare("INSERT INTO runlogs (created_at,run,text) VALUES (?,?,?)").run(Date.now(),"main","RUNLOG\n\nProcessed alerts");
  writes.length = 0; reads.length = 0;
  await notifyRunlogs(env);
  assert.equal(reads.length,0);
  assert.equal(writes.length,0);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM runlogs").get().n,1);
  await notifyRunlogs({...env, DISCORD_WEBHOOK_LOG:"https://discord.example/log"});
  assert.equal(notices,1);
  await notifyRunlogs({...env, DISCORD_WEBHOOK_LOG:"https://discord.example/log"});
  assert.equal(notices,1);
  console.log("Resource optimization: weather changes and clearing, unchanged checks, run-log retention and notification deduplication passed.");
} finally { rmSync(dir,{recursive:true,force:true}); }
