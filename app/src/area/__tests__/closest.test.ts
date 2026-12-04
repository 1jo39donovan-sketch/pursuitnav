import { describe, expect, it } from "vitest";

import { closestLandmark, landmarkName, sideOf } from "../closest";

const here = { lat: 51.55, lng: -0.11 };
const north = (m: number) => ({ lat: here.lat + m / 111_320, lng: here.lng });

describe("closest landmark", () => {
  it("counts schools, parks, squares and estates, not shops", async () => {
    const { LANDMARK_TYPES } = await import("../closest");
    for (const t of ["School", "Park", "Square", "Housing estate", "Station"]) expect(LANDMARK_TYPES.has(t)).toBe(true);
    for (const t of ["Coffee shop", "Hairdresser", "Block of flats"]) expect(LANDMARK_TYPES.has(t)).toBe(false);
  });

  it("picks the nearest within 1.5 km, and says which side", () => {
    const places = [
      { name: "Highbury & Islington", type: "Station", ...north(180) },
      { name: "Whittington Hospital", type: "Hospital with A&E", ...north(900) },
      { name: "Far Park", type: "Park", ...north(5000) },
    ];
    const c = closestLandmark(places, here, 180)!;
    expect(c.name).toBe("Highbury & Islington");
    expect(c.distanceM).toBe(180);
    expect(c.side).toBe("behind");
    expect(closestLandmark(places, here, 0)!.side).toBe("ahead");
    expect(closestLandmark(places, here, null)!.side).toBeNull();
    expect(landmarkName(c)).toBe("Highbury & Islington station");
    expect(closestLandmark([places[2]!], here, 0)).toBeNull();
  });

  it("knows left from right", () => {
    expect(sideOf(0, 90)).toBe("on the right");
    expect(sideOf(0, 270)).toBe("on the left");
    expect(sideOf(350, 10)).toBe("ahead");
    expect(sideOf(90, 280)).toBe("behind");
  });
});
