import { describe, expect, it } from "vitest";

import { kmBetween, labelsNear, namedPoints } from "../mapShared";

describe("block and estate labels near the map", () => {
  // A grid of labels every ~1 km around Holloway Road, 21 × 21.
  const grid = namedPoints(
    Array.from({ length: 441 }, (_, i) => ({
      name: `B${i}`,
      lat: 51.553 + (Math.floor(i / 21) - 10) * 0.009,
      lng: -0.113 + ((i % 21) - 10) * 0.0144,
    })),
  );

  it("keeps only those within about 3 km", () => {
    const near = labelsNear(grid, [-0.113, 51.553]);
    expect(near.features.length).toBeLessThan(60);
    expect(near.features.length).toBeGreaterThan(30);
    for (const f of near.features) {
      const [x, y] = (f.geometry as GeoJSON.Point).coordinates as [number, number];
      expect(kmBetween([-0.113, 51.553], [x, y])).toBeLessThan(4.3);
    }
  });

  it("measures a kilometre", () => {
    expect(kmBetween([-0.113, 51.553], [-0.113, 51.562])).toBeCloseTo(1.0, 1);
  });
});
