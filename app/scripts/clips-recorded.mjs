// Lists which clips are real recordings, not the silent placeholders, for each
// recorded voice (Emma in assets/sounds/clips, George in
// assets/sounds/clips/george), and writes src/navigation/clipsRecorded.ts.
// Run after adding or replacing recordings: `npm run clips`. Opsvale engineering.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../assets/sounds/clips/", import.meta.url).pathname;
const out = new URL("../src/navigation/clipsRecorded.ts", import.meta.url).pathname;
const VOICES = { emma: root, george: join(root, "george") };
// The silent placeholders clips start as: the first set's, and the direction
// phrases' (5 Dec 2026), waiting for their recordings.
const PLACEHOLDERS = new Set([
  "f5eac914bb5297206b8301d092492c7fd33ca215462dccccae4dda6db83c45dd",
  "67cb9666b2fb26d352edc49816709b8ccba75d9ff995d773c0fb831a9ae52466",
]);
const MAX_TOTAL = 3 * 1024 * 1024;

let total = 0;
const recorded = {};
const lines = [];
for (const [voice, dir] of Object.entries(VOICES)) {
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".m4a")).sort() : [];
  let bytes = 0;
  recorded[voice] = [];
  for (const f of files) {
    const data = readFileSync(join(dir, f));
    bytes += statSync(join(dir, f)).size;
    if (!PLACEHOLDERS.has(createHash("sha256").update(data).digest("hex"))) recorded[voice].push(f.replace(/\.m4a$/, ""));
  }
  total += bytes;
  lines.push(`${voice}: ${recorded[voice].length} of ${files.length} recorded, ${Math.round(bytes / 1024)} KB`);
}
console.log(lines.join("\n"));
console.log(`All voices: ${Math.round(total / 1024)} KB`);
if (total > MAX_TOTAL) {
  console.error(`Clips come to ${(total / 1048576).toFixed(1)} MB: keep them under 3 MB in total.`);
  process.exit(1);
}
writeFileSync(
  out,
  `// Which clips are real recordings rather than silent placeholders, per
// recorded voice. Written by \`npm run clips\` (scripts/clips-recorded.mjs):
// don't edit by hand. Until a clip is listed here, the phone's voice says it.
export const RECORDED_CLIPS: Record<"emma" | "george", readonly string[]> = ${JSON.stringify(recorded, null, 2)};
`,
);
