import { describe, expect, it } from "vitest";

import { onDuty, signedOffValue, startsSignedOff } from "../duty";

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

describe("on duty (screen-locked alerts, Android)", () => {
  const on = { code: "TEST-1", signedOff: false, status: "live" };
  it("is on in a running team, signed on", () => {
    expect(onDuty(on)).toBe(true);
    expect(onDuty({ ...on, status: "connecting" })).toBe(true);
    // A blip in signal doesn't stop it: it carries on trying.
    expect(onDuty({ ...on, status: "offline" })).toBe(true);
  });
  it("stops on signing off, leaving, or the team ending", () => {
    expect(onDuty({ ...on, signedOff: true })).toBe(false);
    expect(onDuty({ ...on, code: null })).toBe(false);
    expect(onDuty({ ...on, status: "ended" })).toBe(false);
    expect(onDuty({ ...on, status: "notfound" })).toBe(false);
    expect(onDuty({ ...on, status: "off" })).toBe(false);
  });
});
