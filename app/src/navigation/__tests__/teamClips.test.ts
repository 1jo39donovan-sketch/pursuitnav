import { describe, expect, it } from "vitest";

import { CLIP_KEYS } from "../clips";
import { CAUTION_NEAR_CLIPS, TEAM_CLIP_KEYS, teamMessageClips } from "../teamClips";
import { spokenArrival, spokenArrivalClips, type TeamMessage } from "../../team/messages";

describe("team messages in the recorded voice (Josh, 5 Dec 2026)", () => {
  it("'Go to': team message from the callsign in NATO words, then the location on screen", () => {
    expect(teamMessageClips("go", "CN21E")).toEqual([
      "team-message-from",
      "phonetic-charlie",
      "phonetic-november",
      "phonetic-two",
      "phonetic-one",
      "shift-earlies",
      "go-to-the-location-on-your-screen",
    ]);
  });

  it("cautions and notes the same way, with their details on screen", () => {
    expect(teamMessageClips("caution", "TEST-1")!.at(-1)).toBe("caution-details-on-your-screen");
    expect(teamMessageClips("note", "TEST-1")!.at(-1)).toBe("new-note-on-your-screen");
    expect(CAUTION_NEAR_CLIPS).toEqual(["caution-near-here"]);
  });

  it("never reads typed text in the recorded voice: the phone's voice keeps the full message as its fallback", () => {
    const m = { kind: "go", cs: "TEST-1", text: "", place: { label: "54 Clapham Road", lat: 51.48, lng: -0.12 } } as unknown as TeamMessage;
    const clips = spokenArrivalClips(m)!;
    expect(clips.join(" ")).not.toMatch(/clapham/i);
    expect(spokenArrival(m)).toMatch(/Go to 54 Clapham Road/);
  });

  it("a callsign with nothing to say: the phone's voice says it", () => {
    expect(teamMessageClips("go", "")).toBeNull();
  });

  it("every phrase has a file for both voices", () => {
    for (const k of TEAM_CLIP_KEYS) expect(CLIP_KEYS).toContain(k);
  });
});
