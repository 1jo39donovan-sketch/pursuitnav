// The review of 27 Dec 2026 reproduced two ways the Pursuit screen held an old
// answer for good: a junction that vanished from answers, and a road that
// answers flipped away from without agreeing on another. Both now give way.
import { describe, expect, it } from "vitest";

import { EMPTY_FEED, feedNote, HOLD_MS, nextFeed, shownInfo, type PursuitFeed } from "../serverFeed";
import type { PursuitInfo } from "../../api/pursuit";

const holloway = (junction: PursuitInfo["nextJunction"]): PursuitInfo => ({
  road: "Holloway Road",
  speedLimitMph: 30,
  nextJunction: junction,
});

function answers(start: PursuitFeed, infos: PursuitInfo[], from: number, every = 1000) {
  let feed = start;
  infos.forEach((info, i) => (feed = nextFeed(feed, { status: "ok", info }, from + i * every)));
  return { feed, at: from + (infos.length - 1) * every };
}

describe("Pursuit never holds an old answer for long", () => {
  it("keeps a vanished junction for a few seconds, then drops it", () => {
    const first = nextFeed(EMPTY_FEED, { status: "ok", info: holloway({ name: "Seven Sisters Road", distanceM: 120 }) }, 0);
    const brief = nextFeed(first, { status: "ok", info: holloway(null) }, 1000);
    expect(shownInfo(brief, 1000)?.nextJunction?.name).toBe("Seven Sisters Road");
    const { feed, at } = answers(first, Array.from({ length: 60 }, () => holloway(null)), 1000);
    expect(shownInfo(feed, at)?.nextJunction).toBeNull();
    expect(shownInfo(feed, at)?.road).toBe("Holloway Road");
  });

  it("drops a junction straight away once it's reached", () => {
    const first = nextFeed(EMPTY_FEED, { status: "ok", info: holloway({ name: "Seven Sisters Road", distanceM: 20 }) }, 0);
    expect(shownInfo(nextFeed(first, { status: "ok", info: holloway(null) }, 1000), 1000)?.nextJunction).toBeNull();
  });

  it("shows “—” when answers keep flipping between other roads", () => {
    const first = nextFeed(EMPTY_FEED, { status: "ok", info: holloway(null) }, 0);
    const a: PursuitInfo = { road: "Camden Road", speedLimitMph: 20, nextJunction: null };
    const b: PursuitInfo = { road: "Parkhurst Road", speedLimitMph: 40, nextJunction: null };
    const early = answers(first, [a, b], 1000);
    expect(shownInfo(early.feed, early.at)?.road).toBe("Holloway Road");
    const { feed, at } = answers(first, Array.from({ length: 60 }, (_, i) => (i % 2 ? b : a)), 1000);
    const shown = shownInfo(feed, at);
    expect(shown?.road).toBeNull();
    expect(shown?.speedLimitMph).toBeNull();
    expect(at - 1000).toBeGreaterThan(HOLD_MS);
  });

  it("still moves to a new road once two answers agree", () => {
    const first = nextFeed(EMPTY_FEED, { status: "ok", info: holloway(null) }, 0);
    const camden: PursuitInfo = { road: "Camden Road", speedLimitMph: 20, nextJunction: null };
    const { feed, at } = answers(first, [camden, camden], 1000);
    expect(shownInfo(feed, at)?.road).toBe("Camden Road");
  });

  it("says when the phone is outside the area, not that the server is needed", () => {
    const ok = nextFeed(EMPTY_FEED, { status: "ok", info: holloway(null) }, 0);
    const out = nextFeed(ok, { status: "outside" }, 1000);
    expect(shownInfo(out, 1000)).toBeNull();
    expect(feedNote(out, 1000)?.text).toMatch(/Outside the area/);
    expect(feedNote(out, 1000)?.text).not.toMatch(/server/);
  });
});
