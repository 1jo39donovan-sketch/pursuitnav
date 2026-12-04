import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CLIP_KEYS, characterClip, clipForText, emerClips, PHRASE_CLIPS } from "../clips";
import { RECORDED_CLIPS } from "../clipsRecorded";

const DIR = join(__dirname, "../../../assets/sounds/clips");

describe("recorded clips", () => {
  it("has a file for every clip, and nothing recorded that doesn't exist", () => {
    for (const k of CLIP_KEYS) expect(existsSync(join(DIR, `${k}.m4a`)), k).toBe(true);
    for (const k of RECORDED_CLIPS) expect(CLIP_KEYS).toContain(k);
    expect(CLIP_KEYS).toHaveLength(48);
  });

  it("uses a clip only for an exact prompt that has a real recording", () => {
    expect(clipForText("Turn left now.", [])).toBeNull();
    expect(clipForText("Turn left now.", ["turn-left-now"])).toBe("turn-left-now");
    expect(clipForText("Turn left onto Clapham Road.", ["turn-left-now"])).toBeNull();
    expect(Object.keys(PHRASE_CLIPS).every((t) => !/Road|Street/.test(t))).toBe(true);
  });

  it("plays an EMER from clips only when every character and the phrase are recorded", () => {
    expect(characterClip("N")).toBe("letter-n");
    expect(characterClip("4")).toBe("digit-4");
    expect(characterClip("-")).toBeNull();
    const all = ["letter-n", "letter-i", "digit-1", "digit-4", "needs-urgent-assistance"];
    expect(emerClips(["N", "I", "1", "4"], all)).toEqual(all);
    expect(emerClips(["N", "I", "1", "4"], all.slice(1))).toBeNull();
    expect(emerClips(null, all)).toBeNull();
  });
});
