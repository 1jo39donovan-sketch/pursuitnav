import { describe, expect, it } from "vitest";

import { demoDriveStartedAt, demoFixAt, demoFixNow, setDemoPath } from "../demoDrive";
import patrolRoute from "../patrol-route.json";

const patrol = patrolRoute as [number, number][];

const MPH = 2.23694;

describe("demo drive", () => {
  it("never goes over 20 mph", () => {
    for (let s = 0; s < 600; s++) expect(demoFixAt(s).speed! * MPH).toBeLessThan(20);
  });

  it("starts on the route being navigated and stops at its end", () => {
    const route: [number, number][] = [
      [-0.1, 51.5],
      [-0.1, 51.501],
      [-0.099, 51.501],
    ];
    setDemoPath(route, 1_000);
    const first = demoFixNow(1_000);
    expect([first.lng, first.lat]).toEqual(route[0]);
    expect(first.course).toBeCloseTo(0, 0);
    const end = demoFixNow(1_000 + 3600_000);
    expect([end.lng, end.lat]).toEqual(route[2]);
    expect(end.speed).toBe(0);
    // Back on patrol afterwards.
    setDemoPath(null, 0);
    expect(demoFixNow(0).lat).toBeCloseTo(51.5516, 3);
  });

  it("patrols along the roads themselves, not straight lines that cut corners (PM, 28 Nov)", () => {
    // Road geometry has a point at least every ~100 m on these streets; the
    // old 18-point patrol had legs over 600 m long, through side streets.
    const legs = patrol.slice(1).map((p, i) => Math.hypot((p[0] - patrol[i]![0]) * 69_000, (p[1] - patrol[i]![1]) * 111_000));
    expect(patrol.length).toBeGreaterThan(500);
    expect(Math.max(...legs)).toBeLessThan(150);
  });

  it("a resumed route carries on where the car had got to, not from the start (PM, 28 Nov)", () => {
    // About 1.1 km due north: 8 m/s for 60 s is 480 m along.
    const route: [number, number][] = [
      [-0.1, 51.5],
      [-0.1, 51.51],
    ];
    setDemoPath(route, 61_000, 1_000);
    const fix = demoFixNow(61_000);
    expect(fix.lat).toBeGreaterThan(51.504);
    expect(fix.lat).toBeLessThan(51.5047);
    // The grace for the car's first fixes counts from when it was put on the route.
    expect(demoDriveStartedAt()).toBe(61_000);
  });
});
