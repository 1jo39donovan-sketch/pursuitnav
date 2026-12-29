import { describe, expect, it } from "vitest";

import { onePerPerson, PERSON_STALE_MS, SAME_CALLSIGN_LIVE_MS } from "../people";

const NOW = 1_800_000_000_000;
const row = (memberId: string, callsign: string, agoMs: number, me = false) => ({ memberId, callsign, me, at: NOW - agoMs });
const at = (r: { at: number }) => r.at;

describe("one row per person, never yourself (H4)", () => {
  it("leave and rejoin (or reload and rejoin) gives one row: the newest", () => {
    const list = [row("old", "TEST-2", SAME_CALLSIGN_LIVE_MS + 30_000), row("new", "TEST-2", 5_000)];
    expect(onePerPerson(list, at, "TEST-1", NOW).map((r) => r.memberId)).toEqual(["new"]);
  });

  it("never shows this phone, nor an old entry under its callsign", () => {
    const list = [row("me", "TEST-1", 0, true), row("my-old-id", "test 1", 30_000), row("b", "TEST-2", 1_000)];
    expect(onePerPerson(list, at, "TEST-1", NOW).map((r) => r.memberId)).toEqual(["b"]);
  });

  it("drops someone who has stopped updating", () => {
    const list = [row("gone", "TEST-3", PERSON_STALE_MS + 1_000), row("here", "TEST-4", 10_000)];
    expect(onePerPerson(list, at, "TEST-1", NOW).map((r) => r.memberId)).toEqual(["here"]);
  });

  it("finding 31: two phones under one callsign, both updating, are both shown", () => {
    const list = [row("a", "TEST-2", 20_000), row("b", "TEST-2", 5_000)];
    expect(onePerPerson(list, at, "TEST-1", NOW).map((r) => r.memberId)).toEqual(["a", "b"]);
  });

  it('finding 31: colleagues with "No callsign" don\'t merge into one', () => {
    const list = [row("a", "No callsign", 10_000), row("b", "No callsign", 3_000), row("c", "No callsign", 40_000)];
    expect(onePerPerson(list, at, "TEST-1", NOW)).toHaveLength(3);
  });
});
