import { describe, expect, it } from "vitest";

import { accountSummary, profileMissing, shiftSummary } from "../account";

describe("Account and Session summaries", () => {
  it("sums up the profile, saying what isn't set", () => {
    expect(
      accountSummary({
        service: "Police",
        vehicle: "Car",
        area: "Central North",
        moreAreas: 0,
        roads: "main",
      }),
    ).toBe("Police · Car · Central North · main roads");
    expect(
      accountSummary({
        service: null,
        vehicle: null,
        area: null,
        moreAreas: 0,
        roads: "any",
      }),
    ).toBe("No service · No area · any roads");
    expect(
      accountSummary({
        service: "Fire",
        vehicle: "Pump",
        area: "Camden",
        moreAreas: 2,
        roads: "any",
      }),
    ).toBe("Fire · Pump · Camden +2 · any roads");
  });

  it("lists what's missing from the profile", () => {
    expect(profileMissing({ service: null, areas: 0 })).toEqual(["service", "area"]);
    expect(profileMissing({ service: "police", areas: 0 })).toEqual(["area"]);
    expect(profileMissing({ service: "police", areas: 3 })).toEqual([]);
  });

  it("sums up the shift", () => {
    expect(shiftSummary("NI-31", true)).toBe("NI-31 · blue light on");
    expect(shiftSummary("", false)).toBe("No callsign · blue light off");
  });
});
