// Adds silence to the end of short voice clips, without touching the voice:
// the recording's own AAC frames are copied as they are, then silent ones
// follow. Android's sound system may not start a sound until about a third of
// a second of it has arrived (more on some phones), so the shortest words
// ("two", "one") were never heard the first time (emulator, 29 Dec 2026).
// Playback still ends each word at its exact length (clipLengths.ts), so the
// silence isn't waited for. Safe to run again. Needs ffmpeg.
//   npm run clips:pad        then: npm run clips
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const RATE = 24_000;
const FRAME = 1024;
/** Every clip is at least this long, in samples (0.8 s): longer than the 0.75 s an Android player may wait for. */
const MIN_SAMPLES = 19_200;

const root = new URL("../assets/sounds/clips/", import.meta.url).pathname;
const pack = JSON.parse(readFileSync(join(root, "clip-lengths.json"), "utf8"));
const tmp = mkdtempSync(join(tmpdir(), "clips-"));
const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);

/** The frames of an ADTS stream. */
function frames(data) {
  const out = [];
  for (let i = 0; i + 7 <= data.length; ) {
    const size = ((data[i + 3] & 3) << 11) | (data[i + 4] << 3) | (data[i + 5] >> 5);
    if (data[i] !== 0xff || size < 7) throw new Error("Not an ADTS stream");
    out.push(data.subarray(i, i + size));
    i += size;
  }
  return out;
}

ffmpeg("-f", "lavfi", "-i", `anullsrc=r=${RATE}:cl=mono`, "-t", "1", "-c:a", "aac", "-b:a", "32k", join(tmp, "silence.aac"));
// Well past its start, so it's silence following silence.
const silent = frames(readFileSync(join(tmp, "silence.aac")))[8];

let padded = 0;
for (const [dir, groups] of [
  [root, ["emma-v4", "dir-emma", "team-emma"]],
  [join(root, "george"), ["george-v4", "dir-george", "team-george"]],
]) {
  const lengths = Object.assign({}, ...groups.map((g) => pack.clips[g] ?? {}));
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".m4a"))) {
    if (!lengths[f.slice(0, -4)] || lengths[f.slice(0, -4)].samples >= MIN_SAMPLES) continue;
    const file = join(dir, f);
    const stream = join(tmp, "voice.aac");
    ffmpeg("-i", file, "-c", "copy", stream);
    const voice = frames(readFileSync(stream));
    const want = Math.ceil((MIN_SAMPLES + FRAME) / FRAME);
    if (voice.length >= want) continue;
    writeFileSync(stream, Buffer.concat([...voice, ...Array(want - voice.length).fill(silent)]));
    // The first frame is the encoder's priming, marked to be skipped as in the originals.
    ffmpeg("-itsoffset", String(-FRAME / RATE), "-i", stream, "-c", "copy", "-avoid_negative_ts", "disabled", "-brand", "M4A ", file);
    padded++;
  }
}
rmSync(tmp, { recursive: true });
console.log(`Padded ${padded} clips to at least ${MIN_SAMPLES / RATE} s.`);
