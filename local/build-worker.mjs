import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";

const source = new URL("../worker/worker.js", import.meta.url);
const directory = new URL("./generated/", import.meta.url);
const output = new URL("./generated/worker.mjs", import.meta.url);

mkdirSync(directory, { recursive: true });
rmSync(output, { force: true });

let code = readFileSync(source, "utf8").replace(/\r\n/g, "\n");

function replaceChecked(from, to, expected) {
  const count = code.split(from).length - 1;

  if (count !== expected) {
    throw new Error(
      `Upstream compatibility check failed: ${from}. ` +
      `Expected ${expected}, found ${count}.`
    );
  }

  code = code.replaceAll(from, to);
}

replaceChecked(
  'timeZone: "America/New_York"',
  'timeZone: env.TIMEZONE || "America/New_York"',
  3
);

replaceChecked(
  "function formatLocalTime(iso)",
  "function formatLocalTime(env, iso)",
  1
);

replaceChecked(
  "formatLocalTime(x.ends)",
  "formatLocalTime(env, x.ends)",
  1
);

replaceChecked(
  "function localTime(ms)",
  "function localTime(env, ms)",
  1
);

replaceChecked(
  "function postOut(r)",
  "function postOut(r, env)",
  1
);

replaceChecked(
  ".map(postOut)",
  ".map((r) => postOut(r, env))",
  2
);

replaceChecked(
  "...postOut(r)",
  "...postOut(r, env)",
  1
);

const calls = [
  ["w.at", 1],
  ["st.at", 3],
  ["r.last_seen", 1],
  ["now", 2],
  ["r.created_at", 5],
  ["r.claimed_at", 1],
  ["r.updated_at", 2],
  ["wx.updated_at", 1],
  ["storm.updated_at", 1],
  ["last.created_at", 1],
  ["r.auto_post_at", 3],
  ["r.published_at", 2],
  ["row.auto_post_at", 1],
  ["Date.now()", 1],
  ["r.checked_at", 1],
  ["x.at", 1],
  ["last", 1],
  ["x.created_at", 1]
];

for (const [argument, count] of calls) {
  replaceChecked(
    `localTime(${argument})`,
    `localTime(env, ${argument})`,
    count
  );
}

if (/\blocalTime\((?!env, )/.test(code)) {
  throw new Error("Unrecognized localTime call detected.");
}

if (/\bformatLocalTime\((?!env, )/.test(code)) {
  throw new Error("Unrecognized formatLocalTime call detected.");
}

// Evaluate the original transcript before replacing it with a diagnostic string.
replaceChecked(
  '  const webhookJunk = junkReason(alert.transcription);\n  if (webhookJunk) alert.transcription = `(tones were sent, but the transcript was unreadable: ${webhookJunk})`;\n  const hasText = String(alert.transcription || "").trim().length > 0;',
  '  const hasText = String(alert.transcription || "").trim().length > 0;\n  const webhookJunk = junkReason(alert.transcription);\n  if (webhookJunk) alert.transcription = `(tones were sent, but the transcript was unreadable: ${webhookJunk})`;',
  1
);

writeFileSync(output, code, "utf8");

console.log("BC Scribe Worker generated successfully.");
console.log("Upstream source remains unchanged.");