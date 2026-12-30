// Seamless joins between recorded clips (PM, 5 Dec 2026: crackles and little
// breaks between words). The cause was holes at the joins: decoded AAC
// carries the encoder's padding (1,024 samples of priming at the start, a
// remainder at the end), and gaps and fades were stacked between words. Now
// each clip is cut to its exact length (clipLengths.ts) and the next word
// starts 5 ms before the last one ends, overlapping as a plain sum: the files
// already fade in and out over those 5 ms, so nothing else is added. Pure,
// so it can be tested; the players use it.
import { CLIP_OVERLAP_SAMPLES, CLIP_SAMPLE_RATE } from "./clipLengths";

/** The AAC encoder's priming at the start of every file, in samples at 24 kHz. */
export const AAC_PRIMING_SAMPLES = 1024;
/**
 * Every clip file is at least this long, in samples at 24 kHz (0.8 s): silence
 * follows the shorter recordings (scripts/pad-clips.mjs), as Android may not
 * start a sound until most of that has arrived. Never waited for: a word ends
 * at its exact length.
 */
export const CLIP_MIN_SAMPLES = 19_200;

/**
 * Which part of a decoded clip is the recording: `start` and `length` in the
 * decoded buffer's own samples. `samples` is the exact length at 24 kHz; a
 * buffer decoded at another rate (Web Audio decodes to the device's rate,
 * often 44.1 or 48 kHz) has both counts scaled. A decoder that kept the
 * priming leaves it at the start, so it's skipped; one that dropped it (as
 * Apple's do, from the file's own trim data) starts at 0.
 */
export function trimRange(decodedLength: number, samples: number, rate: number): { start: number; length: number } {
  const scale = rate / CLIP_SAMPLE_RATE;
  const want = Math.round(samples * scale);
  const priming = Math.round(AAC_PRIMING_SAMPLES * scale);
  const inFile = Math.round(Math.max(samples, CLIP_MIN_SAMPLES) * scale);
  const start = decodedLength - inFile >= priming ? priming : 0;
  return { start, length: Math.max(0, Math.min(want, decodedLength - start)) };
}

/** The overlap between words at a rate, in samples: 120 at 24 kHz (5 ms). */
export function overlapAt(rate: number): number {
  return Math.round(CLIP_OVERLAP_SAMPLES * (rate / CLIP_SAMPLE_RATE));
}

/** Where each clip starts, in samples from the first: each one `overlap` before the previous ends. */
export function joinStarts(lengths: readonly number[], overlap: number): number[] {
  const starts: number[] = [];
  let at = 0;
  for (const len of lengths) {
    starts.push(at);
    at += len - overlap;
  }
  return starts;
}

/** The whole sentence's length: the clips' lengths less one overlap per join. */
export function joinedLength(lengths: readonly number[], overlap: number): number {
  if (!lengths.length) return 0;
  return lengths.reduce((a, b) => a + b, 0) - overlap * (lengths.length - 1);
}

/** On a phone: each clip's start in ms from the first, from the exact lengths at 24 kHz. */
export function joinStartsMs(samples: readonly number[]): number[] {
  return joinStarts(samples, CLIP_OVERLAP_SAMPLES).map((s) => (s / CLIP_SAMPLE_RATE) * 1000);
}

/** How long a stop takes to fade out: never a hard cut (a click). */
export const STOP_RAMP_S = 0.005;
