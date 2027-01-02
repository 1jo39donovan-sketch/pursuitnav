import { describe, expect, it } from "vitest";

import { doorFeatures, doorNumber, doorOn, parseDoors, tappedBuilding, whyNoSave } from "../doors";

// A house about 7 m wide and 11 m deep.
const house = (lng: number): [number, number][] => [
  [lng, 51.5353], [lng + 0.0001, 51.5353], [lng + 0.0001, 51.5354], [lng, 51.5354], [lng, 51.5353],
];
const building = (lng: number) => ({ geometry: { type: "Polygon" as const, coordinates: [house(lng)] } });
const at = (lng: number, lat: number) => ({ geometry: { type: "Point" as const, coordinates: [lng, lat] } });
const TAP: [number, number] = [-0.10098, 51.53532];

describe("door numbers the team adds", () => {
  it("takes door numbers only", () => {
    expect(["14", "14 a", "12–16"].map(doorNumber)).toEqual(["14", "14A", "12-16"]);
    expect(["", "Flat", "0", "14 Smith"].map(doorNumber)).toEqual([null, null, null, null]);
  });

  it("finds the tapped building, its middle, and that only a neighbour is numbered", () => {
    const b = tappedBuilding([building(-0.1009), building(-0.101)], [at(-0.10085, 51.53535)], TAP)!;
    expect(b.numbered).toBe(false);
    expect(b.at[0]).toBeCloseTo(-0.10095, 6);
    expect(b.at[1]).toBeCloseTo(51.53535, 6);
    expect(tappedBuilding([building(-0.1009)], [], TAP)).toBeNull();
  });

  it("counts a number inside it or on its wall as the building's own", () => {
    for (const n of [at(-0.10097, 51.53538), at(-0.10095, 51.5353), at(-0.10095, 51.535295)])
      expect(tappedBuilding([building(-0.101)], [n], TAP)!.numbered).toBe(true);
    // The map's data joins all the 14s nearby into one feature.
    const all14s = { geometry: { type: "MultiPoint" as const, coordinates: [[-0.12, 51.5], [-0.10097, 51.53538]] } };
    expect(tappedBuilding([building(-0.101)], [all14s], TAP)!.numbered).toBe(true);
    expect(tappedBuilding([building(-0.101)], [], TAP, true)!.numbered).toBe(true);
  });

  it("treats a long shape as a terrace, door by door, unless it has just one number", () => {
    // 60 m long, drawn as one building.
    const row = { geometry: { type: "Polygon" as const, coordinates: [[[-0.101, 51.5353], [-0.10014, 51.5353], [-0.10014, 51.5354], [-0.101, 51.5354], [-0.101, 51.5353]]] } };
    expect(tappedBuilding([row], [at(-0.1002, 51.53535)], TAP)!.numbered).toBe(true); // A block: 280.
    const doors = [at(-0.1002, 51.53535), at(-0.1003, 51.53535)];
    const gap = tappedBuilding([row], doors, TAP)!;
    expect(gap).toMatchObject({ house: false, at: TAP, numbered: false });
    expect(tappedBuilding([row], [...doors, at(-0.10096, 51.53533)], TAP)!.numbered).toBe(true);
    const next = { lat: 51.53532, lng: -0.1009, number: "16" }; // Next door, 5.5 m along.
    expect(doorOn(gap, [next])).toBeUndefined();
    expect(doorOn(gap, [next, { lat: 51.53532, lng: -0.10096, number: "14" }])?.number).toBe("14");
  });

  it("matches an added door to its building", () => {
    const b = tappedBuilding([building(-0.101)], [], TAP)!;
    const added = [{ id: "1", lat: 51.53535, lng: -0.10095, number: "14", road: "Devonia Road" }];
    expect(doorOn(b, added)?.number).toBe("14");
    expect(doorFeatures(added).features.map((f) => f.properties!.label)).toEqual(["14"]);
  });

  it("leaves out anything malformed", () => {
    expect(parseDoors([{ id: "1", lat: 1, lng: 2, number: "3", road: "x" }, { id: "2", lat: "x" }, null])).toHaveLength(1);
    expect(parseDoors("nope")).toEqual([]);
  });
});

describe("why Save is greyed out", () => {
  const ok = { typed: "14", looking: false, problem: null, street: "Noel Road" };
  const has = "This building already has a number: 7.";
  it("says the building has a number, before and while one is typed", () => {
    for (const typed of ["", "1", "14", "x"]) expect(whyNoSave({ ...ok, typed, problem: has, street: null })).toBe(has);
  });
  it("gives each other reason, and none when it can be pressed or nothing is typed", () => {
    expect(whyNoSave(ok)).toBeNull();
    expect(whyNoSave({ ...ok, typed: " ", street: null })).toBeNull();
    expect(whyNoSave({ ...ok, typed: "flat" })).toContain("14A");
    expect(whyNoSave({ ...ok, street: null })).toBe("Pick the street.");
    expect(whyNoSave({ ...ok, street: null, looking: true })).toContain("Finding");
  });
});
