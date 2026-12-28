// "Arrived" only near the destination, and progress never jumps to a later
// leg that passes close by (review of 27 Dec 2026, finding 5).
import { describe, expect, it } from "vitest";

import type { Maneuver, Route } from "../../api/routes";
import { prepare, progressAt } from "../progress";

const LAT = 51.54;
const LNG = -0.11;
const M_LNG = 0.00719 / 500; // degrees of longitude per metre here
const M_LAT = 0.0027 / 300; // degrees of latitude per metre
const m = (begin: number, end: number, lengthM: number): Maneuver => ({
  type: 1,
  instruction: "Drive on.",
  streetNames: ["Upper Street"],
  lengthM,
  timeS: lengthM / 10,
  beginShapeIndex: begin,
  endShapeIndex: end,
});

describe("arriving", () => {
  // 500 m east, ending at the destination.
  const straight: Route = {
    durationS: 50,
    distanceM: 500,
    shape: [
      [LNG, LAT],
      [LNG + 500 * M_LNG, LAT],
    ],
    maneuvers: [m(0, 1, 500), { ...m(1, 1, 0), type: 4, instruction: "You have arrived." }],
  };
  const p = prepare(straight);

  it("says arrived at the destination", () => {
    expect(progressAt(p, { lng: LNG + 490 * M_LNG, lat: LAT }).arrived).toBe(true);
  });

  it("doesn't say arrived 200 m past it, off the route", () => {
    const past = progressAt(p, { lng: LNG + 700 * M_LNG, lat: LAT });
    expect(past.remainingM).toBe(0);
    expect(past.arrived).toBe(false);
  });

  it("doesn't say arrived level with the end but on another street", () => {
    expect(progressAt(p, { lng: LNG + 495 * M_LNG, lat: LAT + 150 * M_LAT }).arrived).toBe(false);
  });
});

describe("snapping to the route", () => {
  // Out 600 m east, up 30 m, back 600 m west: the way back passes 30 m from the way out.
  const loop: Route = {
    durationS: 120,
    distanceM: 1230,
    shape: [
      [LNG, LAT],
      [LNG + 600 * M_LNG, LAT],
      [LNG + 600 * M_LNG, LAT + 30 * M_LAT],
      [LNG, LAT + 30 * M_LAT],
    ],
    maneuvers: [m(0, 1, 600), m(1, 2, 30), m(2, 3, 600)],
  };
  const p = prepare(loop);

  it("stays on the leg being driven when a later leg is a little closer", () => {
    // 100 m along the way out, drifted 16 m towards the way back (14 m from it).
    const here = progressAt(p, { lng: LNG + 100 * M_LNG, lat: LAT + 16 * M_LAT }, 0);
    expect(here.segment).toBe(0);
    expect(here.along).toBeLessThan(200);
  });

  it("still finds the car after a GPS gap well past the stretch ahead", () => {
    // Far along the way back, more than the stretch ahead from the start.
    const later = progressAt(p, { lng: LNG + 50 * M_LNG, lat: LAT + 30 * M_LAT }, 2);
    expect(later.segment).toBe(2);
  });
});
