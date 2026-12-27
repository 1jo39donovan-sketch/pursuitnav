// An old or rough fix must never keep the road, limit or speed on screen
// (review of 27 Dec 2026, finding 1).
import { describe, expect, it } from "vitest";

import { fixState, LOST_MOVING_MS, LOST_STILL_MS, ROUGH_M, usableForMatching } from "../fixAge";

const fix = (age: number, speed: number | null, accuracy: number | null = 5) => ({
  timestamp: 100_000 - age,
  speed,
  accuracy,
});

describe("fix freshness by the real clock", () => {
  it("trusts a recent, accurate fix", () => {
    expect(fixState(fix(1000, 15), 100_000)).toBe("ok");
  });

  it("calls a moving car's fix lost after 10 s (a tunnel)", () => {
    expect(fixState(fix(LOST_MOVING_MS + 1, 15), 100_000)).toBe("lost");
  });

  it("gives a parked phone longer: it may not report until it moves", () => {
    expect(fixState(fix(LOST_MOVING_MS + 1, 0), 100_000)).toBe("ok");
    expect(fixState(fix(LOST_STILL_MS + 1, 0), 100_000)).toBe("lost");
    expect(fixState(fix(LOST_STILL_MS + 1, null), 100_000)).toBe("lost");
  });

  it("won't name a road from a very rough fix", () => {
    expect(fixState(fix(1000, 15, ROUGH_M + 1), 100_000)).toBe("rough");
  });

  it("says when there's no fix at all", () => {
    expect(fixState(null, 100_000)).toBe("none");
  });

  it("sends only recent, accurate fixes for map matching", () => {
    const fixes = [fix(40_000, 10), fix(2000, 10, 80), fix(1000, 10)];
    expect(usableForMatching(fixes, 100_000, 30_000)).toEqual([fixes[2]]);
    expect(usableForMatching([fix(40_000, 10)], 100_000, 30_000)).toEqual([]);
  });
});
