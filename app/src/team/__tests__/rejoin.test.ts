import { describe, expect, it } from "vitest";

import { noTeamAnswer, REJOIN_TRIES } from "../rejoin";

const NOW = 1_800_000_000_000;

describe("after the server forgets a team (H3)", () => {
  it("a phone that was in it (kept across a reload) remakes it while there's time left", () => {
    expect(noTeamAnswer({ seen: true, starter: false, endsAt: NOW + 3600_000, now: NOW, tries: 1, hasFix: true })).toEqual({
      status: "connecting",
      remake: true,
    });
  });

  it("says it couldn't rejoin after a few failed tries, rather than going quiet", () => {
    expect(
      noTeamAnswer({ seen: true, starter: false, endsAt: NOW + 3600_000, now: NOW, tries: REJOIN_TRIES + 1, hasFix: true }),
    ).toEqual({ status: "ended", remake: true });
  });

  it("doesn't remake a team whose 12 hours are up, or one it never saw", () => {
    expect(noTeamAnswer({ seen: true, starter: false, endsAt: NOW - 1, now: NOW, tries: 1, hasFix: true }).remake).toBe(false);
    expect(noTeamAnswer({ seen: false, starter: false, endsAt: null, now: NOW, tries: 1, hasFix: true })).toEqual({
      status: "notfound",
      remake: false,
    });
  });
});
