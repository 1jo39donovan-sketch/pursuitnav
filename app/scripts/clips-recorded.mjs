// Lists which clips in assets/sounds/clips are real recordings, not the silent
// placeholders, and writes src/navigation/clipsRecorded.ts. Run after dropping
// recordings in: `npm run clips`. Opsvale engineering.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = new URL("../assets/sounds/clips/", import.meta.url).pathname;
const out = new URL("../src/navigation/clipsRecorded.ts", import.meta.url).pathname;
// The silent placeholder every clip starts as.
const PLACEHOLDER = "f5eac914bb5297206b8301d092492c7fd33ca215462dccccae4dda6db83c45dd";
const MAX_TOTAL = 3 * 1024 * 1024;

const files = readdirSync(dir).filter((f) => f.endsWith(".m4a"));
let total = 0;
const recorded = [];
for (const f of files.sort()) {
  const bytes = readFileSync(join(dir, f));
  total += statSync(join(dir, f)).size;
  if (createHash("sha256").update(bytes).digest("hex") !== PLACEHOLDER) recorded.push(f.replace(/\.m4a$/, ""));
}
if (total > MAX_TOTAL) {
  console.error(`Clips come to ${(total / 1048576).toFixed(1)} MB: keep them under 3 MB in total.`);
  process.exit(1);
}
writeFileSync(
  out,
  `// Which clips in assets/sounds/clips are real recordings rather than the
// silent placeholders. Written by \`npm run clips\` (scripts/clips-recorded.mjs):
// don't edit by hand. Until a clip is listed here, the phone's voice says it.
export const RECORDED_CLIPS: readonly string[] = ${JSON.stringify(recorded, null, 2).replace(/"/g, '"')};
`,
);
console.log(`${recorded.length} of ${files.length} clips recorded; ${(total / 1024).toFixed(0)} KB in all.`);
