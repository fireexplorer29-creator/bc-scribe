
// Brazoria County custom image rendering test.
// No network requests, Mapbox charges, or AI API calls.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import { buildSvg, accentFor } from "../src/render.js";

const dir = fileURLToPath(new URL("../", import.meta.url));

await initWasm(
  fs.readFileSync(
    path.join(dir, "node_modules", "@resvg", "resvg-wasm", "index_bg.wasm")
  )
);

// Load production fonts.
const fonts = [
  "Oswald_700Bold.ttf",
  "Inter_600SemiBold.ttf",
  "Inter_400Regular.ttf",
].map((f) => fs.readFileSync(path.join(dir, "fonts", f)));

// Load the actual Radio.bc-scanner.org logo.
const logo = fs.readFileSync(path.join(dir, "logo.png"));

if (logo.length <= 200) {
  throw new Error("Custom logo is missing or is still a placeholder.");
}

const logoPngBase64 = logo.toString("base64");

console.log(`Logo loaded: ${logo.length} bytes`);

// Fictional incident examples for layout testing only.
const cases = [
  {
    name: "structure-fire",
    emoji: "🔥",
    line1: "Structure Fire",
    line2: "Working structure fire",
    line3: "Alvin, Brazoria Co, TX",
  },
  {
    name: "vehicle-crash",
    emoji: "🚗",
    line1: "Vehicle Crash",
    line2: "FM 1462 & Brister Road",
    line3: "Brazoria County, TX",
  },
  {
    name: "police-incident",
    emoji: "🚓",
    line1: "Police Activity",
    line2: "Multiple units responding",
    line3: "Pearland, Brazoria Co, TX",
  },
  {
    name: "water-rescue",
    emoji: "🌊",
    line1: "Water Rescue",
    line2: "Rescue units responding",
    line3: "Surfside Beach, Brazoria Co, TX",
  },
  {
    name: "gas-leak",
    emoji: "⚠️",
    line1: "Gas Leak",
    line2: "Fire department responding",
    line3: "Angleton, Brazoria Co, TX",
  },
  {
    name: "text-only",
    emoji: "🔥",
    line1: "Structure Fire",
    line2: "Multiple departments responding",
    line3: "Lake Jackson, Brazoria Co, TX",
    noMap: true,
  },
];

const outputDir = path.join(dir, "test", "brazoria-output");

fs.mkdirSync(outputDir, { recursive: true });

for (const c of cases) {
  const svg = buildSvg({
    line1: c.line1,
    line2: c.line2,
    line3: c.line3,
    accent: accentFor(c.emoji),
    mapPngBase64: null,
    logoPngBase64,
    noMap: c.noMap || false,
  });

  const png = new Resvg(svg, {
    font: {
      fontBuffers: fonts,
      loadSystemFonts: false,
      defaultFontFamily: "Inter",
    },
    fitTo: {
      mode: "width",
      value: 2048,
    },
  }).render().asPng();

  const output = path.join(outputDir, `${c.name}.png`);

  fs.writeFileSync(output, png);

  console.log(`Created: ${c.name}.png`);
}

console.log("");
console.log("All Brazoria County rendering tests completed.");
console.log(`Output folder: ${outputDir}`);
console.log("No external API calls were made.");
