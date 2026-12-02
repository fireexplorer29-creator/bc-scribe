// Local render test with no network: placeholder map, real fonts. Writes test/out-*.png
import fs from "fs";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { buildSvg, accentFor, mapboxStaticUrl } from "../src/render.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
const dir = fileURLToPath(new URL("../", import.meta.url));
await initWasm(fs.readFileSync(path.join(dir, "node_modules", "@resvg", "resvg-wasm", "index_bg.wasm")));
const fonts = ["Oswald_700Bold.ttf", "Inter_600SemiBold.ttf", "Inter_400Regular.ttf"].map((f) => fs.readFileSync(path.join(dir, "fonts", f)));
const cases = [
  { e: "🔥", l1: "Structure Fire", l2: "Working fire", l3: "Ashland, Boyd Co, KY" },
  { e: "🚗", l1: "Vehicle Crash", l2: "Two vehicles, injuries reported", l3: "Rush Township, Scioto Co, OH" },
  { e: "⚠️", l1: "Gas Leak", l2: "Building evacuated", l3: "Lucasville, Scioto Co, OH" },
  { e: "🔥", l1: "Possible Structure Fire", l2: "", l3: "Portsmouth, Scioto Co, OH" },
];
for (const [i, c] of cases.entries()) {
  const svg = buildSvg({ line1: c.l1, line2: c.l2, line3: c.l3, accent: accentFor(c.e), mapPngBase64: null });
  const png = new Resvg(svg, { font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng();
  fs.writeFileSync(path.join(dir, "test", `out-${i}.png`), png);
}
// With a logo (a test circle): the text shrinks to keep clear of it.
const logo = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><circle cx="150" cy="150" r="140" fill="#2f80ed"/></svg>`);
const logoPng = new Resvg(logo.toString()).render().asPng();
const svgL = buildSvg({ line1: "Vehicle Crash", l2: "", line2: "Two vehicles, injuries reported", line3: "Huntington, Cabell Co, WV", accent: accentFor("🚗"), mapPngBase64: null, logoPngBase64: Buffer.from(logoPng).toString("base64") });
fs.writeFileSync(dir + "test/out-logo.png", new Resvg(svgL, { font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng());
// Text-only image (map=off): the 1.91:1 banner.
const svgN = buildSvg({ line1: "Structure Fire", line2: "Working fire", line3: "Ashland, Boyd Co, KY", accent: accentFor("🔥"), mapPngBase64: null, logoPngBase64: Buffer.from(logoPng).toString("base64"), noMap: true });
fs.writeFileSync(dir + "test/out-nomap.png", new Resvg(svgN, { font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng());
for (const [n, noMap] of [["tall", false], ["card", true]]) fs.writeFileSync(dir + `test/out-${n}.png`, new Resvg(buildSvg({ line1: "Vehicle Crash", line2: "Injuries reported", line3: "Huntington, Cabell Co, WV", accent: accentFor("🚗"), mapPngBase64: null, logoPngBase64: Buffer.from(logoPng).toString("base64"), noMap, tall: true }), { font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: "Inter" } }).render().asPng());
console.log(mapboxStaticUrl({ lon: -82.64, lat: 38.48, mode: "block", accent: accentFor("🚗"), token: "pk.TEST" }).slice(0, 160));
console.log("ok");
