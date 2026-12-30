import { describe, expect, it } from "vitest";

import {
  autoEnded,
  autoEndedText,
  emerBlocked,
  emerPlaceText,
  coverageText,
  freshness,
  liveEmers,
  liveSearches,
  locatesToAnswer,
  myLocates,
  searchCoverage,
  signalFeatures,
  spokenEmer,
  toSignal,
  withAddresses,
  withPositions,
  latePositions,
  parseWaiting,
  type Signal,
  type SignalBody,
} from "../signals";

const NOW = 1_800_000_000_000;
let n = 0;
function sig(body: Partial<SignalBody>, from: string, at = NOW - 60_000, me = "me"): Signal {
  const id = `id${n++}`;
  const s = toSignal(
    { id, from, blob: "", at, expiresAt: at + 3600_000 },
    { v: 1, cs: from.toUpperCase(), to: null, ...body },
    me,
    NOW,
  );
  if (!s) throw new Error(`not a signal: ${JSON.stringify(body)}`);
  return s;
}
const here = { lat: 51.55, lng: -0.11, label: "Holloway Rd" };

describe("reading signals", () => {
  it("drops what isn't one, what's run out, and what's for someone else", () => {
    const m = { id: "a", from: "x", blob: "", at: NOW, expiresAt: NOW + 1000 };
    expect(toSignal(m, { v: 1, kind: "go", cs: "X", to: null }, "me", NOW)).toBeNull();
    expect(toSignal(m, { v: 1, sig: "nonsense", cs: "X", to: null }, "me", NOW)).toBeNull();
    expect(toSignal({ ...m, expiresAt: NOW }, { v: 1, sig: "locate", cs: "X", to: "me" }, "me", NOW)).toBeNull();
    expect(toSignal(m, { v: 1, sig: "locate", cs: "X", to: "someone" }, "me", NOW)).toBeNull();
    expect(toSignal(m, { v: 1, sig: "locate", cs: "X", to: "me" }, "me", NOW)?.sig).toBe("locate");
    // A search needs a place, an EMER can come before its own; a stand-down needs what it stands down.
    expect(toSignal(m, { v: 1, sig: "search", cs: "X", to: null }, "me", NOW)).toBeNull();
    expect(toSignal(m, { v: 1, sig: "emer", cs: "X", to: null }, "me", NOW)?.sig).toBe("emer");
    expect(toSignal(m, { v: 1, sig: "emer-end", cs: "X", to: null }, "me", NOW)).toBeNull();
    expect(toSignal(m, { v: 1, sig: "search", cs: "X", to: null, place: here, r: 99999 }, "me", NOW)?.r).toBe(2000);
  });
});

describe("Locate", () => {
  it("answers each request once", () => {
    const a = sig({ sig: "locate", to: "me" }, "ni31");
    const b = sig({ sig: "locate", to: "me" }, "ni14");
    expect(locatesToAnswer([a, b], new Set()).map((s) => s.id)).toEqual([a.id, b.id]);
    expect(locatesToAnswer([a, b], new Set([a.id])).map((s) => s.id)).toEqual([b.id]);
  });

  it("pairs a request with its answer, and says when none came", () => {
    const asked = sig({ sig: "locate", to: "ni14" }, "me", NOW - 10_000);
    const old = sig({ sig: "locate", to: "nw30" }, "me", NOW - 60_000);
    const answer = sig({ sig: "located", to: "me", ref: asked.id, place: here, fixAt: NOW - 5000 }, "ni14");
    const list = myLocates([asked, old, answer], NOW);
    expect(list[0]!.answer?.id).toBe(answer.id);
    expect(list[0]!.noAnswer).toBe(false);
    expect(list[1]!.answer).toBeNull();
    expect(list[1]!.noAnswer).toBe(true);
  });
});

describe("EMER", () => {
  it("is live until stood down, with who's responding", () => {
    const e = sig({ sig: "emer", place: here, onCs: "NI14", text: "2 suspects" }, "ni14");
    const going = sig({ sig: "responding", ref: e.id }, "nw30");
    const meGoing = sig({ sig: "responding", ref: e.id }, "me");
    const live = liveEmers([e, going, meGoing], NOW);
    expect(live).toHaveLength(1);
    expect(live[0]!.who).toBe("NI14");
    expect(live[0]!.responders).toEqual(["NW30", "ME"]);
    expect(live[0]!.imResponding).toBe(true);
    expect(spokenEmer(live[0]!)).toBe("November India one four, needs urgent assistance.");
    const end = sig({ sig: "emer-end", ref: e.id }, "nw30");
    expect(liveEmers([e, going, end], NOW)).toHaveLength(0);
  });

  it("names whoever raised it when it's on a place", () => {
    const e = sig({ sig: "emer", place: here }, "ni31");
    expect(liveEmers([e], NOW)[0]!.who).toBe("NI31");
  });
});

describe("area search", () => {
  it("knows who's searching", () => {
    const s = sig({ sig: "search", place: here, r: 600, text: "Shoplifter" }, "nw30", NOW - 600_000);
    const join = sig({ sig: "search-join", ref: s.id }, "me", NOW - 500_000);
    const join2 = sig({ sig: "search-join", ref: s.id }, "ni14", NOW - 400_000);
    const leave = sig({ sig: "search-leave", ref: s.id }, "ni14", NOW - 300_000);
    const [state] = liveSearches([s, join, join2, leave], "me", NOW);
    expect(state!.units.sort()).toEqual(["me", "nw30"]);
    expect(state!.imIn).toBe(true);
    const end = sig({ sig: "search-end", ref: s.id }, "nw30");
    expect(liveSearches([s, end], "me", NOW)).toHaveLength(0);
  });

  it("colours what's been driven inside the area by how long ago", () => {
    const s = sig({ sig: "search", place: here, r: 500 }, "nw30", NOW - 40 * 60_000);
    // North along a road from the centre: 5 points 50 m apart, each a minute apart.
    const step = 50 / 111_320;
    const drive = (startMinAgo: number) =>
      [0, 1, 2, 3, 4].map((i) => ({ lat: here.lat + i * step, lng: here.lng, at: NOW - (startMinAgo - i) * 60_000 }));
    // Before the search started: not counted.
    const before = drive(60);
    // 32 to 28 minutes ago: crosses from over 30 min to 10–30 min.
    const old = drive(32);
    const fresh = drive(5);
    const { pieces, metres } = searchCoverage(s, [before, old, fresh], NOW);
    expect(pieces.map((p) => p.freshness)).toEqual(["old", "recent", "fresh"]);
    expect(Math.round(metres.fresh)).toBe(200);
    expect(coverageText(metres)).toBe("400 m driven inside the area: 200 m in the last 10 min");
    // Outside the circle: not counted.
    const far = drive(5).map((p) => ({ ...p, lat: p.lat + 0.02 }));
    expect(searchCoverage(s, [far], NOW).pieces).toHaveLength(0);
    expect(coverageText({ fresh: 0, recent: 0, old: 0 })).toBe("Nothing driven inside the area yet");
  });

  it("ages", () => {
    expect(freshness(5 * 60_000)).toBe("fresh");
    expect(freshness(15 * 60_000)).toBe("recent");
    expect(freshness(45 * 60_000)).toBe("old");
  });
});

describe("on the maps", () => {
  it("draws EMERs as points and searches as a circle and lines", () => {
    const e = sig({ sig: "emer", place: here, onCs: "NI14" }, "ni14");
    const s = sig({ sig: "search", place: here, r: 300 }, "nw30");
    const [state] = liveSearches([s], "me", NOW);
    const f = signalFeatures(liveEmers([e], NOW), [
      { state: state!, pieces: [{ points: [here, { lat: here.lat + 0.001, lng: here.lng }], freshness: "fresh" }] },
    ]);
    expect(f.map((x) => [x.geometry.type, x.properties])).toEqual([
      ["LineString", { line: "search" }],
      ["LineString", { line: "fresh" }],
      // Just "EMER" on the map: its place may not be where NI14 is (5 Dec).
      ["Point", { id: `emer:${e.id}`, name: "EMER", emer: true }],
    ]);
  });
});

describe("stress-test fixes (4 Dec)", () => {
  it("B7: 'Seen, can't attend' reaches everyone, the raiser included", () => {
    const e = sig({ sig: "emer", place: here, onCs: "TEST-6" }, "t6");
    const seen = sig({ sig: "emer-seen", ref: e.id }, "t5");
    const seen2 = sig({ sig: "emer-seen", ref: e.id }, "me");
    const [state] = liveEmers([e, seen, seen2], NOW);
    expect(state!.seenBy).toEqual(["T5", "ME"]);
    expect(state!.responders).toEqual([]);
  });

  it("B16: a new raise from the same phone replaces its older EMER", () => {
    const old = sig({ sig: "emer", place: here }, "t2", NOW - 120_000);
    const newer = sig({ sig: "emer", place: here }, "t2", NOW - 10_000);
    const other = sig({ sig: "emer", place: here }, "t3", NOW - 60_000);
    expect(liveEmers([old, newer, other], NOW).map((e) => e.emer.id)).toEqual([newer.id, other.id]);
  });

  it("finding 15: one phone's EMERs for two colleagues are both live", () => {
    const forA = sig({ sig: "emer", place: here, onCs: "TEST-7" }, "t2", NOW - 120_000);
    const forB = sig({ sig: "emer", place: here, onCs: "TEST-8" }, "t2", NOW - 10_000);
    expect(liveEmers([forA, forB], NOW).map((e) => e.who)).toEqual(["TEST-8", "TEST-7"]);
  });

  it("finding 15: standing down the newer raise for someone doesn't bring back the older one", () => {
    const old = sig({ sig: "emer", place: here, onCs: "TEST-7" }, "t2", NOW - 120_000);
    const newer = sig({ sig: "emer", place: here, onCs: "test 7" }, "t2", NOW - 10_000);
    const end = sig({ sig: "emer-end", ref: newer.id }, "t2", NOW - 5_000);
    expect(liveEmers([old, newer], NOW).map((e) => e.emer.id)).toEqual([newer.id]);
    expect(liveEmers([old, newer, end], NOW)).toEqual([]);
  });

  it("B15: an EMER that ran out by itself is said to have ended automatically", () => {
    const m = { id: "x", from: "t6", blob: "", at: NOW - 3600_000, expiresAt: NOW - 1 };
    const e = { ...sig({ sig: "emer", place: here, onCs: "TEST-6" }, "t6"), ...m };
    expect(autoEnded([e], NOW).map(autoEndedText)).toEqual(["EMER TEST-6 ended automatically (1 h)"]);
    const end = sig({ sig: "emer-end", ref: "x" }, "t5");
    expect(autoEnded([e, end], NOW)).toEqual([]);
  });

  it("B10: the driven total never goes down, and says when driving has stopped", async () => {
    const { coverageSummary } = await import("../signals");
    const first = coverageSummary({ fresh: 800, recent: 0, old: 0 }, 0);
    expect(first.text).toBe("800 m driven inside the area: 800 m in the last 10 min");
    // Later the oldest points have dropped off the shared drive: the total stays.
    const later = coverageSummary({ fresh: 0, recent: 0, old: 300 }, first.total);
    expect(later.total).toBe(800);
    expect(later.text).toBe("800 m driven inside the area: no driving in the last 10 min");
  });
});

describe("an EMER sent before the phone had a position", () => {
  const first = () => sig({ sig: "emer", rid: "r1", text: "2 suspects" }, "ni14", NOW - 60_000);
  const second = (from = "ni14") => sig({ sig: "emer", rid: "r2", ref: "r1", place: here, fixAt: NOW }, from, NOW - 30_000);

  it("alerts at once, says the position isn't known, and stays off the map", () => {
    const [e] = liveEmers(withPositions([first()]), NOW);
    expect(emerPlaceText(e!.emer)).toBe("Position not known yet");
    expect(spokenEmer(e!)).toContain("needs urgent assistance");
    expect(signalFeatures([e!], [])).toEqual([]);
  });

  it("gets its position and address from the one that follows, as the same EMER", () => {
    const a = first();
    const b = second();
    const address = sig({ sig: "address", ref: "r2", place: { ...here, label: "1 Holloway Rd" } }, "ni14");
    const live = liveEmers(withPositions(withAddresses([a, b, address])), NOW);
    expect(live).toHaveLength(1);
    // The same ID, so it isn't announced again, nor lost to anyone who has acknowledged it.
    expect(live[0]!.emer).toMatchObject({ id: a.id, text: "2 suspects", place: { label: "1 Holloway Rd" }, positionId: b.id });
  });

  it("a position that arrives after its EMER was stood down is taken back, by its sender only", () => {
    const a = { ...first(), mine: true };
    const b = { ...second(), mine: true };
    const end = (at: number) => sig({ sig: "emer-end", ref: a.id }, "ni31", at);
    expect(latePositions(withPositions([a, b, end(b.at - 1)]))).toEqual([b.id]);
    expect(latePositions(withPositions([a, b, end(b.at + 1)]))).toEqual([]);
    expect(latePositions(withPositions([a, b]))).toEqual([]);
    expect(latePositions(withPositions([{ ...a, mine: false }, { ...b, mine: false }, end(b.at - 1)]))).toEqual([]);
  });

  it("is still waiting for its position after a restart", () => {
    const w = { rid: "r1", raisedAt: NOW, text: "2 suspects" };
    expect(parseWaiting(JSON.stringify(w))).toEqual(w);
    for (const bad of ["", "null", "{", '{"rid":1}']) expect(parseWaiting(bad)).toBeNull();
  });

  it("responding to, or standing down, either one counts for both", () => {
    const a = first();
    const b = second();
    const going = sig({ sig: "responding", ref: b.id }, "ni31");
    expect(liveEmers(withPositions([a, b, going]), NOW)[0]!.responders).toEqual(["NI31"]);
    for (const ref of [a.id, b.id])
      expect(liveEmers(withPositions([a, b, sig({ sig: "emer-end", ref }, "ni31")]), NOW)).toEqual([]);
  });

  it("only from the phone that sent the first; on its own it's an EMER like any other", () => {
    const a = first();
    const other = second("nw30");
    expect(liveEmers(withPositions([a, other]), NOW)).toHaveLength(2);
    expect(liveEmers(withPositions([second()]), NOW)[0]!.emer.place?.label).toBe("Holloway Rd");
  });
});

it("says what's needed before an EMER can be sent", () => {
  expect(emerBlocked(false, "NI14")).toBe("Join or start a team first");
  expect(emerBlocked(true, " ")).toBe("Add your callsign first");
  expect(emerBlocked(true, "NI14")).toBeNull();
});
