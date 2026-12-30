import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { CLIP_KEYS, clipForText, emerClips, PHRASE_CLIPS, recordedVoiceOf } from "../clips";
import { DIRECTION_CLIP_KEYS } from "../directionClips";
import { TEAM_CLIP_KEYS } from "../teamClips";
import { CLIP_MIN_SAMPLES } from "../clipJoin";
import { CLIP_SAMPLES } from "../clipLengths";
import { CLIP_MAX_MS } from "../clipPlayer";
import { RECORDED_CLIPS } from "../clipsRecorded";

// The clip player (for its 3 s limit) loads React Native and the settings store: stand-ins.
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../../storage/store", () => ({ store: { getSetting: () => null, setSetting: () => {} } }));

const DIR = join(__dirname, "../../../assets/sounds/clips");
const VOICE_DIRS = { emma: DIR, george: join(DIR, "george") };

describe("recorded clips", () => {
  it("has Emma's and George's v4 file for every clip, all recorded, nothing extra, under 3 MB together", () => {
    let bytes = 0;
    for (const [voice, dir] of Object.entries(VOICE_DIRS)) {
      for (const k of CLIP_KEYS) {
        const f = join(dir, `${k}.m4a`);
        expect(existsSync(f), `${voice}/${k}`).toBe(true);
        bytes += statSync(f).size;
      }
      // Every clip is a real recording (v4, the directions and the team messages,
      // all approved 5 Dec), and nothing in the folder is unused.
      expect([...RECORDED_CLIPS[voice as "emma" | "george"]].sort()).toEqual([...CLIP_KEYS].sort());
      const files = readdirSync(dir).filter((f) => f.endsWith(".m4a")).map((f) => f.replace(/\.m4a$/, ""));
      expect(files.sort()).toEqual([...CLIP_KEYS].sort());
      // Each has its exact length, for seamless joins.
      for (const k of CLIP_KEYS) expect(CLIP_SAMPLES[voice as "emma" | "george"][k], `${voice}/${k}`).toBeGreaterThan(0);
      // And each file is long enough for Android to start its sound (npm run clips:pad).
      for (const k of CLIP_KEYS) {
        const data = readFileSync(join(dir, `${k}.m4a`));
        const frames = data.readUInt32BE(data.indexOf("stsz") + 12);
        expect((frames - 1) * 1024, `${voice}/${k}`).toBeGreaterThanOrEqual(CLIP_MIN_SAMPLES);
      }
    }
    // 51 fixed phrases and callsign words, and the 50 direction phrases. The single
    // letters and digits are gone (5 Dec): callsigns use the NATO words.
    expect(CLIP_KEYS).toHaveLength(51 + DIRECTION_CLIP_KEYS.length + TEAM_CLIP_KEYS.length);
    expect(TEAM_CLIP_KEYS).toHaveLength(5);
    expect(DIRECTION_CLIP_KEYS).toHaveLength(50);
    // v4, the directions and the team messages come to 3,107,022 bytes (2.96 MiB).
    expect(bytes).toBeLessThan(3 * 1024 * 1024);
  });

  it("every direction phrase is recorded in both voices, so no prompt falls back for a missing phrase", () => {
    for (const voice of ["emma", "george"] as const)
      for (const k of DIRECTION_CLIP_KEYS) expect(RECORDED_CLIPS[voice], `${voice}/${k}`).toContain(k);
  });

  it("every team-message phrase is recorded in both voices, so no team message falls back", () => {
    for (const voice of ["emma", "george"] as const)
      for (const k of TEAM_CLIP_KEYS) {
        expect(RECORDED_CLIPS[voice], `${voice}/${k}`).toContain(k);
        expect(CLIP_SAMPLES[voice][k], `${voice}/${k}`).toBeGreaterThan(0);
      }
  });

  it("every clip fits the app's 3 s clip limit: George's team lines (2.64 s, 2.53 s) and the longest, 2.71 s", () => {
    let longest = 0;
    for (const voice of ["emma", "george"] as const)
      for (const k of CLIP_KEYS) longest = Math.max(longest, CLIP_SAMPLES[voice][k]! / 24000);
    expect(CLIP_SAMPLES.george["go-to-the-location-on-your-screen"]! / 24000).toBeCloseTo(2.635, 3);
    expect(CLIP_SAMPLES.george["caution-details-on-your-screen"]! / 24000).toBeCloseTo(2.532, 3);
    // The longest is George's "Take the slip road on the right now" (v4 directions).
    expect(longest).toBeCloseTo(2.71, 3);
    expect(longest * 1000).toBeLessThan(CLIP_MAX_MS);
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
