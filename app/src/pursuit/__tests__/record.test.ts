import { describe, expect, it } from "vitest";

import {
  addPoint,
  AIDE_MEMOIRE,
  endRecord,
  expired,
  keyMoments,
  KEEP_MS,
  newRecord,
  reportText,
  SAMPLE_MS,
  summarise,
  toCsv,
  type PursuitPoint,
} from "../record";

const T0 = new Date(2026, 11, 6, 14, 2, 0).getTime();

function pt(s: number, over: Partial<PursuitPoint> = {}): PursuitPoint {
  return {
    t: T0 + s * 1000,
    lat: 51.4723 + s * 0.0001,
    lng: -0.1228 + s * 0.0001,
    acc: 5,
    mph: 25,
    limit: 30,
    road: "Clapham Road",
    heading: "NE",
    borough: "Lambeth",
    junction: "Stockwell Road",
    ...over,
  };
}

function drive(points: PursuitPoint[], endAt?: number) {
  let r = newRecord("p1", T0, "TEST-1");
  for (const p of points) r = addPoint(r, p);
  return endAt === undefined ? r : endRecord(r, T0 + endAt * 1000);
}

describe("recording", () => {
  it("adds a point every 2 seconds, not every fix", () => {
    const r = drive([pt(0), pt(1), pt(2), pt(3), pt(4)]);
    expect(r.points.map((p) => p.t - T0)).toEqual([0, 2000, 4000]);
    expect(SAMPLE_MS).toBe(2000);
  });

  it("adds one at once when the road or limit changes", () => {
    const r = drive([
      pt(0),
      pt(1, { road: "Kennington Park Road" }),
      pt(1.5, { limit: 20, road: "Kennington Park Road" }),
    ]);
    expect(r.points).toHaveLength(3);
  });

  it("adds nothing once ended", () => {
    const r = drive([pt(0)], 1);
    expect(addPoint(r, pt(5))).toBe(r);
    expect(r.endedAt).toBe(T0 + 1000);
  });

  it("is deleted after 7 days", () => {
    const r = newRecord("p1", T0, "");
    expect(expired(r, T0 + KEEP_MS - 1)).toBe(false);
    expect(expired(r, T0 + KEEP_MS)).toBe(true);
    expect(KEEP_MS).toBe(7 * 24 * 3600_000);
  });
});

describe("summary", () => {
  it("duration, distance, top speed and roads in order", () => {
    const r = drive(
      [pt(0), pt(2, { mph: 40 }), pt(4, { road: "Kennington Park Road", mph: 35 }), pt(6, { road: "Clapham Road" })],
      10,
    );
    const s = summarise(r);
    expect(s.durationS).toBe(10);
    expect(s.topMph).toBe(40);
    expect(s.roads).toEqual(["Clapham Road", "Kennington Park Road", "Clapham Road"]);
    expect(s.miles).toBeCloseTo(0.049, 2);
  });

  it("each stretch over the limit, with the top speed", () => {
    const r = drive([
      pt(0, { mph: 25 }),
      pt(2, { mph: 42 }),
      pt(4, { mph: 48 }),
      pt(6, { mph: 28 }),
      pt(8, { mph: 33 }),
    ]);
    expect(summarise(r).overLimit).toEqual([
      { from: T0 + 2000, to: T0 + 4000, road: "Clapham Road", limit: 30, topMph: 48 },
      { from: T0 + 8000, to: T0 + 8000, road: "Clapham Road", limit: 30, topMph: 33 },
    ]);
  });

  it("a stretch over the limit is split by road", () => {
    const r = drive([pt(0, { mph: 28, limit: 20 }), pt(2, { mph: 28, limit: 20, road: "Holloway Road" })]);
    expect(summarise(r).overLimit.map((o) => o.road)).toEqual(["Clapham Road", "Holloway Road"]);
  });

  it("doesn't count unknown limits as over", () => {
    expect(summarise(drive([pt(0, { mph: 70, limit: null })])).overLimit).toEqual([]);
  });
});

describe("for the statement", () => {
  const r = drive(
    [
      pt(0),
      pt(2, { mph: 42 }),
      pt(4, { mph: 28 }),
      pt(6, { road: "Kennington Park Road", limit: 20, junction: null }),
      pt(70, { road: "Kennington Park Road", limit: 20, mph: 18, junction: null }),
    ],
    72,
  );

  it("key moments: start, over and back, new road, every minute, end", () => {
    expect(keyMoments(r).map((m) => m.text)).toEqual([
      "Start: Clapham Road, north-eastbound, 25 mph in a 30, approaching Stockwell Road",
      "Over the limit: Clapham Road, north-eastbound, 42 mph in a 30, approaching Stockwell Road",
      "Back within the limit: Clapham Road, north-eastbound, 28 mph in a 30, approaching Stockwell Road",
      "Onto, over the limit: Kennington Park Road, north-eastbound, 25 mph in a 20",
      "Back within the limit: Kennington Park Road, north-eastbound, 18 mph in a 20",
      "End pursuit: Kennington Park Road, Lambeth",
    ]);
  });

  it("the text says it's an aide-memoire, with times, callsign and the over-limit stretches", () => {
    const text = reportText(r, "1.0.0");
    expect(text).toContain("BlueRoute pursuit record, TEST-1");
    expect(text).toContain("6 Dec 2026, 14:02:00 to 14:03:12");
    expect(text).toContain(AIDE_MEMOIRE);
    expect(text).toContain("Roads: Clapham Road → Kennington Park Road");
    expect(text).toContain("14:02:02–14:02:02  Clapham Road: up to 42 mph in a 30");
    expect(text).toContain("14:02:06  Onto, over the limit: Kennington Park Road");
  });

  it("the CSV has every point, with commas in names quoted", () => {
    const csv = toCsv(drive([pt(0, { road: "High Street, Brixton" }), pt(2)])).split("\n");
    expect(csv[0]).toContain("Aide-memoire");
    expect(csv[1]).toBe("time,latitude,longitude,accuracy_m,speed_mph,limit_mph,road,heading,borough,next_junction");
    expect(csv[2]).toBe(
      '6 Dec 2026 14:02:00,51.472300,-0.122800,5,25,30,"High Street, Brixton",NE,Lambeth,Stockwell Road',
    );
    expect(csv).toHaveLength(4);
  });
});

describe("the start", () => {
  it("is the tap, even if the first GPS fix is a moment older", () => {
    let r = newRecord("p1", T0 + 900, "");
    r = addPoint(r, pt(0));
    expect(keyMoments(r)[0]!.t).toBe(T0 + 900);
  });
});
