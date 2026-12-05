import { describe, expect, it } from "vitest";

import { signedOffValue, startsSignedOff } from "../duty";

describe("signed off when the app opens (UX29)", () => {
  it("starts a new install signed off", () => {
    expect(startsSignedOff(null, null)).toBe(true);
  });

  it("keeps the officer's own choice after that", () => {
    expect(startsSignedOff(signedOffValue(false), "2026-12-05")).toBe(false);
    expect(startsSignedOff(signedOffValue(true), "2026-12-05")).toBe(true);
    expect(startsSignedOff(signedOffValue(false), null)).toBe(false);
  });

  it("leaves a phone set up before this signed on, as it was", () => {
    expect(startsSignedOff(null, "2026-11-20")).toBe(false);
    // Earlier builds stored "" for signed on.
    expect(startsSignedOff("", "2026-11-20")).toBe(false);
  });
});
