// The talkgroups connector tool: ThinLine's /systems and /talkgroups, faked here.
import assert from "node:assert/strict";
const W = (await import("./worker.mjs")).default;
let old = false;
globalThis.fetch = async (u) => {
  u = String(u);
  if (old) return new Response("not found", { status: 404 });
  if (u.includes("/api/public/v1/systems")) return new Response(JSON.stringify({ systems: [{ systemRef: 39053, label: "Gallia OH Public Safety", talkgroupCount: 2 }, { systemRef: 21019, label: "Boyd KY Public Safety", talkgroupCount: 1 }] }));
  if (u.includes("/api/public/v1/talkgroups")) {
    const ref = new URL(u).searchParams.get("systemRef");
    const all = [
      { systemRef: 39053, talkgroupRef: 101, label: "GALFIREPG", name: "Gallia Fire Paging", tag: "Fire Dispatch", groups: ["Fire"], systemLabel: "Gallia OH Public Safety" },
      { systemRef: 39053, talkgroupRef: 102, label: "GALSO", name: "Gallia Sheriff", tag: "Law Dispatch", groups: ["Law"], systemLabel: "Gallia OH Public Safety" },
      { systemRef: 21019, talkgroupRef: 1939, label: "BCFIREPG", name: "Boyd Fire Paging", tag: "Fire Dispatch", groups: [], systemLabel: "Boyd KY Public Safety" },
    ];
    return new Response(JSON.stringify({ talkgroups: ref ? all.filter((t) => String(t.systemRef) === ref) : all }));
  }
  return new Response("{}");
};
const env = { MCP_SECRET: "s", TLR_HOST: "https://tlr.example", TLR_API_KEY: "k" };
const mcp = async (name, args) => { const r = await W.fetch(new Request("https://x/mcp", { method: "POST", headers: { Authorization: "Bearer s" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }), env, {}); const j = await r.json(); const t = j.result.content[0].text; return j.result.isError ? "ERR " + t : JSON.parse(t); };
const tl = await (await W.fetch(new Request("https://x/mcp", { method: "POST", headers: { Authorization: "Bearer s" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }), env, {})).json();
assert.ok(tl.result.tools.some((t) => t.name === "talkgroups"));
const sys = await mcp("talkgroups", {});
assert.equal(sys.systems[0].label, "Boyd KY Public Safety");
assert.equal(sys.systems[1].system_ref, 39053);
const g = await mcp("talkgroups", { system_ref: [39053] });
assert.equal(g.count, 2);
assert.equal(g.talkgroups[0], "Gallia OH Public Safety [39053/101] GALFIREPG | Gallia Fire Paging | Fire Dispatch | Fire");
const s = await mcp("talkgroups", { search: "fire paging" });
assert.equal(s.count, 2);
const none = await mcp("talkgroups", { system_ref: [39079] });
assert.equal(none.count, 0); assert.ok(none.hint);
old = true;
assert.match(await mcp("talkgroups", {}), /^ERR .*26\.12\.01/);
console.log("talkgroups ok");
