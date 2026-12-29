import { describe, expect, it } from "vitest";

import { CLIP_OVERLAP_SAMPLES, CLIP_SAMPLE_RATE, CLIP_SAMPLES } from "../clipLengths";
import { AAC_PRIMING_SAMPLES, joinedLength, joinStarts, overlapAt, trimRange } from "../clipJoin";

describe("cutting each clip to its exact length (v4 clip-lengths.json)", () => {
  it("cuts a buffer longer than its count to the count, skipping the AAC priming", () => {
    // turn-left-now: 28,200 samples; decoded with 1,024 priming and 472 remainder still on.
    expect(trimRange(28200 + 1024 + 472, 28200, 24000)).toEqual({ start: AAC_PRIMING_SAMPLES, length: 28200 });
  });

  it("takes a decoder that already dropped the priming from the start", () => {
    expect(trimRange(28200 + 472, 28200, 24000)).toEqual({ start: 0, length: 28200 });
    expect(trimRange(28200, 28200, 24000)).toEqual({ start: 0, length: 28200 });
  });

  it("doesn't take the silence after a short clip for priming", () => {
    // phonetic-two: 6,312 samples in a file of 0.8 s, with its priming dropped, then kept.
    expect(trimRange(19456, 6312, 24000)).toEqual({ start: 0, length: 6312 });
    expect(trimRange(20480, 6312, 24000)).toEqual({ start: AAC_PRIMING_SAMPLES, length: 6312 });
  });

  it("scales the counts when decoded at another rate (Web Audio decodes to the device's rate)", () => {
    expect(trimRange((28200 + 1496) * 2, 28200, 48000)).toEqual({ start: 2048, length: 56400 });
    expect(overlapAt(48000)).toBe(240);
    expect(overlapAt(24000)).toBe(120);
  });

  it("never runs past the end of a short buffer", () => {
    expect(trimRange(1000, 28200, 24000)).toEqual({ start: 0, length: 1000 });
  });

  it("uses the pack's counts: 24 kHz, 120-sample overlaps, a length for every clip", () => {
    expect(CLIP_SAMPLE_RATE).toBe(24000);
    expect(CLIP_OVERLAP_SAMPLES).toBe(120);
    expect(CLIP_SAMPLES.emma["turn-left-now"]).toBe(28200);
    expect(CLIP_SAMPLES.george["phonetic-alpha"]).toBe(9288);
  });
});

describe("joining words with no gap", () => {
  it("starts each clip exactly 120 samples before the previous one ends", () => {
    expect(joinStarts([9288, 11000, 28200], 120)).toEqual([0, 9168, 20048]);
  });

  it("the whole: the lengths less 120 per join, and no gap anywhere", () => {
    const lengths = [9288, 11000, 28200];
    const starts = joinStarts(lengths, 120);
    expect(joinedLength(lengths, 120)).toBe(9288 + 11000 + 28200 - 240);
    for (let i = 1; i < lengths.length; i++) expect(starts[i - 1]! + lengths[i - 1]! - starts[i]!).toBe(120);
    expect(starts.at(-1)! + lengths.at(-1)!).toBe(joinedLength(lengths, 120));
  });
});
