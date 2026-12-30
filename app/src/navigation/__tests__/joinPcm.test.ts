import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { AAC_PRIMING_SAMPLES, CLIP_MIN_SAMPLES } from "../clipJoin";
import { CLIP_OVERLAP_SAMPLES, CLIP_SAMPLES } from "../clipLengths";
import { fromMuLaw, joinToWav, packOffsets } from "../joinPcm";

const pack = (voice: string) => new Uint8Array(readFileSync(new URL(`../../../assets/sounds/clips/${voice}.dat`, import.meta.url)));
const samplesOf = (wav: Uint8Array) => new Int16Array(wav.buffer, 44);
const CALL = ["phonetic-charlie", "phonetic-one", "phonetic-one", "shift-earlies", "needs-urgent-assistance"];

describe("a prompt's words joined into one file", () => {
  it.each(["emma", "george"] as const)("holds every %s clip at its exact length", (voice) => {
    const total = Object.values(CLIP_SAMPLES[voice]).reduce((a, b) => a + b, 0);
    expect(pack(voice).length).toBe(total);
  });

  it("decodes mu-law", () => {
    expect([0xff, 0x7f, 0x80, 0x00].map(fromMuLaw)).toEqual([0, -0, 32124, -32124]);
  });

  it("has no gap between words, however many times one is said", () => {
    for (const voice of ["emma", "george"] as const) {
      const lengths = CLIP_SAMPLES[voice];
      const bytes = pack(voice);
      const offsets = packOffsets(lengths);
      const made = joinToWav(bytes, lengths, offsets, CALL)!;
      const out = samplesOf(made.wav);
      const whole = CALL.reduce((sum, k) => sum + lengths[k]!, 0) - CLIP_OVERLAP_SAMPLES * (CALL.length - 1);
      expect(out.length).toBe(whole);
      // Each word is there unchanged, starting 5 ms before the last one ends.
      let start = 0;
      for (const k of CALL) {
        const from = offsets.get(k)!;
        for (let i = CLIP_OVERLAP_SAMPLES; i < lengths[k]! - CLIP_OVERLAP_SAMPLES; i += 97)
          expect(out[start + i]).toBe(fromMuLaw(bytes[from + i]!) || 0);
        start += lengths[k]! - CLIP_OVERLAP_SAMPLES;
      }
    }
  });

  it("is a WAV file of plain 24 kHz sound", () => {
    const { wav, samples } = joinToWav(pack("emma"), CLIP_SAMPLES.emma, packOffsets(CLIP_SAMPLES.emma), CALL)!;
    const b = Buffer.from(wav);
    expect(b.toString("latin1", 0, 4) + b.toString("latin1", 8, 16) + b.toString("latin1", 36, 40)).toBe("RIFFWAVEfmt data");
    expect([b.readUInt32LE(4), b.readUInt32LE(24), b.readUInt32LE(40)]).toEqual([wav.length - 8, 24_000, samples * 2]);
  });

  it("follows a very short word with silence, so Android starts it", () => {
    const { samples, wav } = joinToWav(pack("emma"), CLIP_SAMPLES.emma, packOffsets(CLIP_SAMPLES.emma), ["phonetic-two"])!;
    expect(samples).toBe(CLIP_MIN_SAMPLES);
    expect(samplesOf(wav).slice(CLIP_SAMPLES.emma["phonetic-two"]! + AAC_PRIMING_SAMPLES).every((v) => v === 0)).toBe(true);
  });

  it("isn't made when a word is missing or the file is cut short", () => {
    const offsets = packOffsets(CLIP_SAMPLES.emma);
    expect(joinToWav(pack("emma"), CLIP_SAMPLES.emma, offsets, ["phonetic-one", "nope"])).toBeNull();
    expect(joinToWav(pack("emma").slice(0, 100), CLIP_SAMPLES.emma, offsets, CALL)).toBeNull();
    expect(joinToWav(pack("emma"), CLIP_SAMPLES.emma, offsets, [])).toBeNull();
  });
});
