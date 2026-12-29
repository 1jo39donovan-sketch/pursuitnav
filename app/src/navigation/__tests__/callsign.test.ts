import { describe, expect, it } from "vitest";

import { callsignParts, normaliseCallsign, spokenCallsign } from "../callsign";
import { BCU_CODES } from "../../team/bcuCodes";

describe("callsigns in the NATO alphabet", () => {
  it("reads a BCU callsign's E, L or N as the shift", () => {
    expect(spokenCallsign("CN21E")).toBe("Charlie November two one Earlies");
    expect(spokenCallsign("AW71L")).toBe("Alpha Whiskey seven one Lates");
    expect(spokenCallsign("AW22N")).toBe("Alpha Whiskey two two Nights");
    expect(callsignParts("CN21E").clips).toEqual([
      "phonetic-charlie",
      "phonetic-november",
      "phonetic-two",
      "phonetic-one",
      "shift-earlies",
    ]);
    expect(callsignParts("AW71L").clips.at(-1)).toBe("shift-lates");
    expect(callsignParts("AW22N").clips.at(-1)).toBe("shift-nights");
  });

  it("reads everything else letter by letter", () => {
    // F isn't a BCU code: the N is November.
    expect(spokenCallsign("F25N")).toBe("Foxtrot two five November");
    expect(spokenCallsign("TEST-1")).toBe("Tango Echo Sierra Tango one");
    expect(spokenCallsign("CN21")).toBe("Charlie November two one");
    expect(spokenCallsign("CN21X")).toBe("Charlie November two one X-ray");
    expect(callsignParts("CN21X").clips.at(-1)).toBe("phonetic-xray");
    // Plain digits: nine, not niner.
    expect(spokenCallsign("A9")).toBe("Alpha nine");
  });

  it("treats spacing, hyphens and case the same", () => {
    expect(normaliseCallsign(" cn 21e ")).toBe("CN21E");
    expect(normaliseCallsign("CN-21-E")).toBe("CN21E");
    expect(spokenCallsign("cn 21e")).toBe("Charlie November two one Earlies");
    expect(callsignParts("CN-21-E")).toEqual(callsignParts("CN21E"));
  });

  it("only knows the BCU codes in the list: the Met's 12 (5 Dec 2026)", () => {
    expect(BCU_CODES).toHaveLength(12);
    expect(BCU_CODES).not.toContain("NI");
    expect(spokenCallsign("NI14N")).toBe("November India one four November");
    expect(spokenCallsign("NI14N", ["NI"])).toBe("November India one four Nights");
  });

  it("says a callsign with nothing readable as typed", () => {
    expect(spokenCallsign("—")).toBe("—");
    expect(spokenCallsign("")).toBe("");
    expect(callsignParts("").clips).toEqual([]);
  });

  it("only expands the shift for exactly two BCU letters", () => {
    // One letter: E is Echo.
    expect(spokenCallsign("C21E")).toBe("Charlie two one Echo");
    // Three letters: all letter by letter.
    expect(spokenCallsign("ABC21E")).toBe("Alpha Bravo Charlie two one Echo");
    expect(callsignParts("ABC21E").clips.at(-1)).toBe("phonetic-echo");
  });
});
