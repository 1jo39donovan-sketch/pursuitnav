import { describe, expect, it } from "vitest";

import {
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
    // An EMER or a search needs a place; a stand-down needs what it stands down.
    expect(toSignal(m, { v: 1, sig: "emer", cs: "X", to: null }, "me", NOW)).toBeNull();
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
    expect(spokenEmer(live[0]!)).toBe("EMER. NI14 needs urgent assistance at Holloway Rd. 2 suspects");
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
      ["Point", { id: `emer:${e.id}`, name: "EMER NI14", emer: true }],
    ]);
  });
});
