import test from "node:test";
import assert from "node:assert/strict";
import worker from "./bc-worker.mjs";
import {budgetDay} from "./ai-budget.mjs";

const secret = "offline-test-secret-not-for-production-123";
const env = {AI_BUDGET_SECRET: secret, DB: {
  prepare(sql) {
    assert.match(sql,/SELECT/);
    return {bind(day) {
      assert.match(day,/^\d{4}-\d{2}-\d{2}$/);
      return {first: async () => ({used:200000})};
    }};
  }
}};
function request(path, token, method="POST", body="{}") {
  return worker.fetch(new Request("https://example.invalid"+path,{
    method, headers: token ? {Authorization:"Bearer "+token} : {},
    ...(method === "POST" ? {body} : {})
  }),env,{});
}
test("missing credentials rejected",async()=>assert.equal((await request("/budget/status")).status,404));
test("incorrect credentials rejected",async()=>assert.equal((await request("/budget/status","wrong")).status,404));
test("authenticated status",async()=>{
  const r=await request("/budget/status",secret);
  assert.equal(r.status,200);
  const data=await r.json();
  assert.equal(data.remaining_micros,50000);
  assert.equal(data.warning,true);
});
test("GET rejected",async()=>assert.equal((await request("/budget/status",secret,"GET")).status,405));
test("unknown operation rejected",async()=>assert.equal((await request("/budget/delete",secret)).status,404));
test("invalid arguments rejected",async()=>assert.equal((await request("/budget/reserve",secret,"POST","[]")).status,400));
test("invalid reservation rejected",async()=>assert.equal((await request("/budget/reserve",secret,"POST",JSON.stringify({request_id:"test",reserved_micros:250001}))).status,400));
test("winter midnight boundary",()=>{
  assert.equal(budgetDay(new Date("2026-12-02T05:59:59Z")),"2026-12-01");
  assert.equal(budgetDay(new Date("2026-12-02T06:00:00Z")),"2026-12-02");
});
test("summer midnight boundary",()=>{
  assert.equal(budgetDay(new Date("2026-07-02T04:59:59Z")),"2026-07-01");
  assert.equal(budgetDay(new Date("2026-07-02T05:00:00Z")),"2026-07-02");
});
