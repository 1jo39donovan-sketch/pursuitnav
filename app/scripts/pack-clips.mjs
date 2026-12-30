// Writes each recorded voice's clips as one file of plain sound
// (assets/sounds/clips/emma.dat and george.dat), so the phone apps can join
// the words of a prompt into a single recording before playing it
// (src/navigation/joinedClip.ts). Each clip is cut to its exact length from
// clip-lengths.json, 8-bit mu-law at 24 kHz, one after another in the order of
// clipLengths.ts. Run after `npm run clips`. Needs ffmpeg.
//   node scripts/pack-clips.mjs
// Not a package.json script: any change to those changes the native fingerprint,
// and phones would then need a new build instead of an update.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../assets/sounds/clips/", import.meta.url).pathname;
const src = readFileSync(new URL("../src/navigation/clipLengths.ts", import.meta.url), "utf8");
const lengths = JSON.parse(src.slice(src.indexOf("= {", src.indexOf("CLIP_SAMPLES")) + 2, src.lastIndexOf(";")));

/** G.711 mu-law, about 37 dB below the voice: well under what the clips' own compression leaves. */
function muLaw(v) {
  const a = Math.min(32635, Math.abs(v)) + 132;
  const exp = 24 - Math.clz32(a);
  return ~((v < 0 ? 0x80 : 0) | (exp << 4) | ((a >> (exp + 3)) & 15)) & 0xff;
}

for (const [voice, dir] of [["emma", root], ["george", join(root, "george")]]) {
  const parts = Object.entries(lengths[voice]).map(([key, samples]) => {
    const pcm = execFileSync("ffmpeg", ["-v", "error", "-i", join(dir, `${key}.m4a`), "-f", "s16le", "-ac", "1", "-ar", "24000", "-"]);
    if (pcm.length < samples * 2) throw new Error(`${voice}/${key} is shorter than its length in clipLengths.ts`);
    return Buffer.from(Array.from({ length: samples }, (_, i) => muLaw(pcm.readInt16LE(i * 2))));
  });
  const all = Buffer.concat(parts);
  writeFileSync(join(root, `${voice}.dat`), all);
  console.log(`${voice}: ${parts.length} clips, ${Math.round(all.length / 1024)} KB`);
}
