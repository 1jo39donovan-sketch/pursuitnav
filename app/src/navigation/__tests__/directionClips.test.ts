import { describe, expect, it } from "vitest";

import { CLIP_KEYS } from "../clips";
import { actionClips, approachClips, DIRECTION_CLIP_KEYS, distanceClip, nowClips } from "../directionClips";
import { spokenDistance } from "../voice";

const m = (type: number, instruction = "") => ({ type, instruction });

describe("every direction in Emma's voice, stitched from phrases (5 Dec 2026)", () => {
  it("has a distance phrase for every distance the voice says, up to a mile", () => {
    for (let metres = 1; metres <= 1650; metres += 5) {
      const said = spokenDistance(metres);
      const clip = distanceClip(metres);
      if (/^1\.\d miles$|^[2-9]/.test(said)) continue;
      expect(clip, `${metres} m: ${said}`).not.toBeNull();
      expect(DIRECTION_CLIP_KEYS).toContain(clip);
      // The phrase says the same as the text.
      const words = clip!.replace(/^in-/, "").replace(/-/g, " ").replace(/^0 (\d) miles$/, "0.$1 miles");
      expect(words).toBe(said);
    }
  });

  it("says each turn without its road name", () => {
    expect(approachClips(180, m(10, "Turn right onto Binfield Road."))).toEqual(["in-200-yards", "turn-right"]);
    expect(approachClips(180, m(24, "Keep left to stay on Binfield Road."))).toEqual(["in-200-yards", "keep-left"]);
    expect(approachClips(400, m(26, "Enter the roundabout and take the 2nd exit onto A3."))).toEqual([
      "in-a-quarter-of-a-mile",
      "at-the-roundabout",
      "take-the-second-exit",
    ]);
  });

  it("chains a close second turn: 'In 300 yards, turn left, then turn right'", () => {
    expect(approachClips(275, m(15), m(10))).toEqual(["in-300-yards", "turn-left", "then", "turn-right"]);
  });

  it("has a short 'now' phrase at the turn", () => {
    expect(nowClips(m(15))).toEqual(["turn-left-now"]);
    expect(nowClips(m(9))).toEqual(["bear-right-now"]);
    expect(nowClips(m(26, "Enter the roundabout and take the 3rd exit."))).toEqual(["at-the-roundabout", "take-the-third-exit"]);
  });

  it("leaves to the phone's voice what has no recorded form (a ferry, a roundabout without its exit)", () => {
    expect(actionClips(m(28))).toBeNull();
    expect(actionClips(m(26, "Enter the roundabout."))).toBeNull();
    expect(approachClips(180, m(28))).toBeNull();
  });

  it("every phrase it can ask for has a file for both voices", () => {
    const all = new Set(CLIP_KEYS);
    for (let type = 0; type <= 40; type++) {
      for (const k of [...(actionClips(m(type, "take the 1st exit")) ?? []), ...(nowClips(m(type, "take the 5th exit")) ?? [])])
        expect(all.has(k), `${type}: ${k}`).toBe(true);
    }
  });
});
