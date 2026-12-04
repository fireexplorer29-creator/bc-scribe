import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { evidenceOperation } from "./listen-evidence.mjs";

const sql = new DatabaseSync(":memory:");
try {
  sql.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, kind TEXT, body TEXT); CREATE TABLE incidents (id INTEGER PRIMARY KEY);");
  sql.exec(readFileSync(new URL("./listen-evidence-schema.sql", import.meta.url), "utf8"));
  const db = { prepare(query) {
    const stmt = sql.prepare(query);
    const bind = (...args) => ({
      first: async () => stmt.get(...args),
      run: async () => stmt.run(...args),
      all: async () => ({results: stmt.all(...args)})
    });
    return {...bind(), bind};
  }};
  sql.exec("INSERT INTO incidents VALUES (1), (2);");
  const insert = sql.prepare("INSERT INTO items VALUES (?, ?, ?)");
  insert.run(10, "alert", "Alvin Fire [1/789]");
  insert.run(11, "alert", "Angleton Fire [1/1512]");
  insert.run(12, "context", "Unrelated [1/1552]");
  assert.deepEqual(await evidenceOperation(db, "save", {incident_id:1, alert_ids:[10,10,12]}), {refs:[[1,789]]});
  sql.exec("DELETE FROM items WHERE id = 10");
  assert.deepEqual(await evidenceOperation(db, "read", {incident_id:1}), {refs:[[1,789]]});
  assert.deepEqual(await evidenceOperation(db, "save", {incident_id:1, alert_ids:[11]}), {refs:[[1,789],[1,1512]]});
  assert.deepEqual(await evidenceOperation(db, "read", {incident_id:2}), {refs:[]});
  await assert.rejects(evidenceOperation(db, "save", {incident_id:1, alert_ids:[-1]}));
  sql.exec("DELETE FROM incidents WHERE id = 1");
  assert.deepEqual(await evidenceOperation(db, "read", {incident_id:1}), {refs:[]});
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM incident_dispatch_refs").get().n, 0);
  console.log("Persistent evidence SQL integration: PASS");
} finally {
  sql.close();
}
