import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CLIP_KEYS, clipForText, emerClips, PHRASE_CLIPS, recordedVoiceOf } from "../clips";
import { DIRECTION_CLIP_KEYS } from "../directionClips";
import { RECORDED_CLIPS } from "../clipsRecorded";

const DIR = join(__dirname, "../../../assets/sounds/clips");
const VOICE_DIRS = { emma: DIR, george: join(DIR, "george") };

describe("recorded clips", () => {
  it("has Emma's and George's file for every clip, all recorded, under 3 MB together", () => {
    let bytes = 0;
    for (const [voice, dir] of Object.entries(VOICE_DIRS)) {
      for (const k of CLIP_KEYS) {
        const f = join(dir, `${k}.m4a`);
        expect(existsSync(f), `${voice}/${k}`).toBe(true);
        bytes += statSync(f).size;
      }
      // Every clip of the first sets is recorded; the direction phrases (5 Dec) may still be placeholders.
      const recorded = new Set(RECORDED_CLIPS[voice as "emma" | "george"]);
      for (const k of CLIP_KEYS.filter((x) => !DIRECTION_CLIP_KEYS.includes(x))) expect(recorded.has(k), `${voice}/${k}`).toBe(true);
    }
    expect(CLIP_KEYS).toHaveLength(87 + DIRECTION_CLIP_KEYS.length);
    expect(bytes).toBeLessThan(3 * 1024 * 1024);
  });

  it("is Emma unless George is chosen", () => {
    expect(recordedVoiceOf(null)).toBe("emma");
    expect(recordedVoiceOf("")).toBe("emma");
    expect(recordedVoiceOf("lewis")).toBe("emma");
    expect(recordedVoiceOf("george")).toBe("george");
  });

  it("uses a clip only for an exact prompt that has a recording in that voice", () => {
    const none = { emma: [], george: [] };
    expect(clipForText("Turn left now.", "emma", none)).toBeNull();
    expect(clipForText("Turn left now.", "emma", { emma: ["turn-left-now"], george: [] })).toBe("turn-left-now");
    expect(clipForText("Turn left now.", "george", { emma: ["turn-left-now"], george: [] })).toBeNull();
    expect(clipForText("Turn left onto Clapham Road.", "emma", { emma: ["turn-left-now"], george: [] })).toBeNull();
    expect(Object.keys(PHRASE_CLIPS).every((t) => !/Road|Street/.test(t))).toBe(true);
  });

  it("builds an EMER from NATO word clips, never single letters", () => {
    expect(emerClips("CN21E")).toEqual([
      "phonetic-charlie",
      "phonetic-november",
      "phonetic-two",
      "phonetic-one",
      "shift-earlies",
      "needs-urgent-assistance",
    ]);
    expect(emerClips("TEST-1", "george")).toEqual([
      "phonetic-tango",
      "phonetic-echo",
      "phonetic-sierra",
      "phonetic-tango",
      "phonetic-one",
      "needs-urgent-assistance",
    ]);
    expect(emerClips("CN21E")!.some((k) => k.startsWith("letter-") || k.startsWith("digit-"))).toBe(false);
    // Any clip missing in that voice: none (the phone's voice says it).
    expect(emerClips("CN21E", "emma", { emma: ["phonetic-charlie"], george: [] })).toBeNull();
    expect(emerClips("--")).toBeNull();
  });
});

describe("server-cached prompts (not built yet)", () => {
  it("answers at once with nothing cached, so the phone's voice says the line", async () => {
    const { promptAudio } = await import("../promptAudio");
    expect(promptAudio.cachedAudio("In 350 yards, turn left onto Clapham Road.", "emma")).toBeNull();
    expect(() => promptAudio.prefetch(["In 350 yards, turn left onto Clapham Road."], "george")).not.toThrow();
  });
});
