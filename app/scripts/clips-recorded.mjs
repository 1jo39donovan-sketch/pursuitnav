// Lists which clips are real recordings, not the silent placeholders, for each
// recorded voice (Emma in assets/sounds/clips, George in
// assets/sounds/clips/george), and writes src/navigation/clipsRecorded.ts.
// Run after adding or replacing recordings: `npm run clips`. Opsvale engineering.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../assets/sounds/clips/", import.meta.url).pathname;
const out = new URL("../src/navigation/clipsRecorded.ts", import.meta.url).pathname;
const lengthsOut = new URL("../src/navigation/clipLengths.ts", import.meta.url).pathname;
// The exact decoded length of each recording, from the voice pack (v4, 5 Dec 2026).
const lengthsFile = join(root, "clip-lengths.json");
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

// Each clip's exact length in samples (24 kHz), from the pack's clip-lengths.json:
// playback trims the decoder's padding to this and joins words seamlessly.
if (existsSync(lengthsFile)) {
  const pack = JSON.parse(readFileSync(lengthsFile, "utf8"));
  // The approved packs' groups, per voice: v4 (5 Dec), directions, team messages (5 Dec).
  const groups = { emma: ["emma-v4", "dir-emma", "team-emma"], george: ["george-v4", "dir-george", "team-george"] };
  const lengths = {};
  for (const [voice, names] of Object.entries(groups)) {
    lengths[voice] = {};
    for (const g of names) for (const [k, v] of Object.entries(pack.clips[g] ?? {})) lengths[voice][k] = v.samples;
    // Only clips that are in the app.
    for (const k of Object.keys(lengths[voice])) if (!recorded[voice].includes(k)) delete lengths[voice][k];
  }
  writeFileSync(
    lengthsOut,
    `// Each recorded clip's exact length in samples at CLIP_SAMPLE_RATE, from the
// voice pack's clip-lengths.json. Written by \`npm run clips\`: don't edit by hand.
// Playback cuts each decoded clip to this, dropping the AAC encoder's padding.
export const CLIP_SAMPLE_RATE = ${pack.sample_rate};
/** How much consecutive clips overlap, in samples: the files' own 5 ms edge fades. */
export const CLIP_OVERLAP_SAMPLES = ${pack.edge_fade_samples};
export const CLIP_SAMPLES: Record<"emma" | "george", Readonly<Record<string, number>>> = ${JSON.stringify(lengths, null, 2)};
`,
  );
  console.log(`Clip lengths: emma ${Object.keys(lengths.emma).length}, george ${Object.keys(lengths.george).length}`);
}
