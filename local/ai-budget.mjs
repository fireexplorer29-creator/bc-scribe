// Call only after authenticating the runner with a dedicated secret.
const LIMIT = 250000;
const dayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit"
});
export function budgetDay(now = new Date()) {
  const p = Object.fromEntries(dayFormat.formatToParts(now).map(x => [x.type,x.value]));
  return p.year + "-" + p.month + "-" + p.day;
}
export async function budgetOperation(db, operation, args = {}) {
  const day = budgetDay();
  if (operation === "status") {
    const row = await db.prepare("SELECT COALESCE(SUM(COALESCE(actual_micros,reserved_micros)),0) AS used FROM ai_budget_requests WHERE budget_day=?").bind(day).first();
    return {day, limit_micros: LIMIT, used_micros: row.used, remaining_micros: Math.max(0,LIMIT-row.used), warning: row.used >= 200000};
  }
  const id = args.request_id;
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error("invalid request ID");
  if (operation === "reserve") {
    const amount = args.reserved_micros;
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > LIMIT) throw new Error("invalid reservation");
    await db.prepare("INSERT INTO ai_budget_requests(request_id,budget_day,reserved_micros) VALUES (?,?,?)").bind(id,day,amount).run();
    return {reserved: true, request_id: id, day, reserved_micros: amount};
  }
  if (operation === "settle") {
    const amount = args.actual_micros;
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error("invalid actual cost");
    const result = await db.prepare("UPDATE ai_budget_requests SET actual_micros=? WHERE request_id=? AND actual_micros IS NULL").bind(amount,id).run();
    if (result.meta.changes !== 1) throw new Error("reservation missing or already settled");
    return {settled: true, request_id: id, actual_micros: amount};
  }
  throw new Error("unknown budget operation");
}
