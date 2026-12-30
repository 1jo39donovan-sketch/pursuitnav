// Joins a prompt's words into one recording, for the phone apps. Each word
// used to have its own player, and an iPhone took about 0.3 to 0.65 s to start
// each one, so a callsign came out in jumps (Josh's recordings, 30 Dec 2026).
// As one file there's nothing to start between words. Same joins as the web
// app: exact lengths, 5 ms overlaps, a plain sum. Pure, so it can be tested.
import { CLIP_MIN_SAMPLES, joinedLength, joinStarts } from "./clipJoin";
import { CLIP_OVERLAP_SAMPLES, CLIP_SAMPLE_RATE } from "./clipLengths";

/** Where each clip starts in its voice's file (scripts/pack-clips.mjs): one after another, in order. */
export function packOffsets(lengths: Readonly<Record<string, number>>): Map<string, number> {
  const at = new Map<string, number>();
  let next = 0;
  for (const [key, samples] of Object.entries(lengths)) {
    at.set(key, next);
    next += samples;
  }
  return at;
}

/** One mu-law byte as a 16-bit sample. */
export function fromMuLaw(byte: number): number {
  const b = ~byte & 0xff;
  const v = ((((b & 15) << 3) + 132) << ((b >> 4) & 7)) - 132;
  return b & 0x80 ? -v : v;
}
const TABLE = Int16Array.from({ length: 256 }, (_, b) => fromMuLaw(b));

const HEADER = 44;

/** The clips joined, as a WAV file. Null if the pack doesn't hold them all. */
export function joinToWav(
  pack: Uint8Array,
  lengths: Readonly<Record<string, number>>,
  offsets: ReadonlyMap<string, number>,
  keys: readonly string[],
): { wav: Uint8Array; samples: number } | null {
  if (!keys.length) return null;
  const sizes: number[] = [];
  for (const k of keys) {
    const at = offsets.get(k);
    if (at == null || at + lengths[k]! > pack.length) return null;
    sizes.push(lengths[k]!);
  }
  const samples = joinedLength(sizes, CLIP_OVERLAP_SAMPLES);
  // Android may not start a sound shorter than this at all: silence follows.
  const total = Math.max(samples, CLIP_MIN_SAMPLES);
  const wav = new Uint8Array(HEADER + total * 2);
  const view = new DataView(wav.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, wav.length - 8, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, CLIP_SAMPLE_RATE, true);
  view.setUint32(28, CLIP_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, total * 2, true);
  // Every phone is little-endian, as WAV is; the header is an even length.
  const out = new Int16Array(wav.buffer, HEADER, total);
  joinStarts(sizes, CLIP_OVERLAP_SAMPLES).forEach((start, w) => {
    const from = offsets.get(keys[w]!)!;
    for (let i = 0; i < sizes[w]!; i++) {
      const v = out[start + i]! + TABLE[pack[from + i]!]!;
      out[start + i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v;
    }
  });
  return { wav, samples: total };
}
