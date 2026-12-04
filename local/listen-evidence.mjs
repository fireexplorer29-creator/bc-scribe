const positive = n => Number.isSafeInteger(n) && n > 0;

export async function evidenceOperation(db, op, args) {
  const id = args.incident_id;
  if (!positive(id)) throw new Error("invalid incident");
  if (op === "save") {
    const ids = args.alert_ids;
    if (!Array.isArray(ids) || ids.length > 100 || !ids.every(positive))
      throw new Error("invalid alert IDs");
    for (const alert of new Set(ids)) {
      const row = await db.prepare("SELECT body FROM items WHERE id = ? AND kind = 'alert'").bind(alert).first();
      const match = row?.body?.split("\n", 1)[0].trimEnd().match(/\[([1-9][0-9]*)\/([1-9][0-9]*)\]$/);
      if (!match) continue;
      const system = Number(match[1]), tg = Number(match[2]);
      if (!positive(system) || !positive(tg)) continue;
      await db.prepare("INSERT OR IGNORE INTO incident_dispatch_refs (incident_id, alert_id, system_ref, talkgroup_ref, created_at) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM incidents WHERE id = ?)").bind(id, alert, system, tg, Date.now(), id).run();
    }
  } else if (op !== "read") throw new Error("invalid operation");
  // Best-effort cleanup; expired source alerts do not remove incident evidence.
  try {
    await db.prepare("DELETE FROM incident_dispatch_refs WHERE NOT EXISTS (SELECT 1 FROM incidents WHERE incidents.id = incident_dispatch_refs.incident_id)").run();
  } catch { /* Cleanup must not prevent feed selection. */ }
  const rows = await db.prepare("SELECT DISTINCT system_ref, talkgroup_ref FROM incident_dispatch_refs WHERE incident_id = ? AND EXISTS (SELECT 1 FROM incidents WHERE id = ?) ORDER BY system_ref, talkgroup_ref").bind(id, id).all();
  return {refs: (rows.results || []).map(r => [r.system_ref, r.talkgroup_ref])};
}
