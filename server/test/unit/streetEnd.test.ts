import { describe, expect, it } from "vitest";

import type { LngLat } from "../../src/geo.js";
import { streetEnd } from "../../src/streetEnd.js";
import type { LocatedEdge, Matcher } from "../../src/valhalla.js";

const DOOR: LngLat = [0.28, 51.57];
const edge = (names: string[], distanceM: number, car = true): LocatedEdge => ({
  names, distanceM, car, at: [0.28 + distanceM / 1e5, 51.57], heading: 0, percentAlong: 0.5, lengthM: 100, shape: [], use: "road",
});
const matcher = (edges: LocatedEdge[]): Matcher => ({
  matchRoad: async () => null,
  locate: async () => edges,
});
const end = (edges: LocatedEdge[], street = "Wivenhoe Road") => streetEnd(matcher(edges), DOOR, street);

describe("ending a route on the address's own street", () => {
  it("moves it from a nearer street behind", async () => {
    expect(await end([edge(["Chelmer Crescent"], 20), edge(["Wivenhoe Road"], 52)])).toEqual(edge([], 52).at);
  });

  it("moves it from an unnamed alley only if the street is a front garden away", async () => {
    expect(await end([edge([], 9), edge(["Wivenhoe Road"], 24)])).toEqual(edge([], 24).at);
    expect(await end([edge([], 9), edge(["Wivenhoe Road"], 60)])).toBe(DOOR);
  });

  it("leaves it when the street is already nearest, or as near", async () => {
    expect(await end([edge(["Wivenhoe Road", "B123"], 10), edge(["Chelmer Crescent"], 20)])).toBe(DOOR);
    expect(await end([edge(["Chelmer Crescent"], 10), edge(["Wivenhoe Road"], 10)])).toBe(DOOR);
  });

  it("knows a street by its abbreviation, and passes over ones cars can't use", async () => {
    expect(await end([edge(["Chelmer Crescent"], 20), edge(["Wivenhoe Road"], 30, false), edge(["Wivenhoe Road"], 40)], "wivenhoe rd.")).toEqual(edge([], 40).at);
  });

  it("leaves it when the street isn't near, or can't be looked up", async () => {
    expect(await end([edge(["Chelmer Crescent"], 20)])).toBe(DOOR);
    const down: Matcher = { matchRoad: async () => null, locate: async () => { throw new Error("down"); } };
    expect(await streetEnd(down, DOOR, "Wivenhoe Road")).toBe(DOOR);
  });
});
