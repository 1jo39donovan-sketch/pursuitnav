import { describe, expect, it } from "vitest";

import { region } from "../../config";
import { mapBounds, outsideArea } from "../mapShared";

describe("how far the map can be moved", () => {
  const dublin = { lat: 53.3498, lng: -6.2603 };
  const islington = { lat: 51.5465, lng: -0.1058 };

  it("is the covered area for a phone in it, or with no position yet", () => {
    expect(outsideArea(islington)).toBe(false);
    expect(outsideArea(null)).toBe(false);
    expect(mapBounds(false)).toEqual(region.maxBounds);
  });

  it("takes in both the phone and the area when the phone is outside it", () => {
    expect(outsideArea(dublin)).toBe(true);
    const [w, s, e, n] = mapBounds(true);
    for (const p of [dublin, islington]) expect(p.lng > w && p.lng < e && p.lat > s && p.lat < n).toBe(true);
  });
});
