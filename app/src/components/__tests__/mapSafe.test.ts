import { describe, expect, it } from "vitest";

import { hasLayer, sourceOf } from "../mapSafe";

/** A map whose style has gone (closing, or failed to load): maplibre throws then. */
const broken = {
  getSource: () => {
    throw new TypeError("Cannot read properties of null (reading 'getSource')");
  },
  getLayer: () => {
    throw new TypeError("Cannot read properties of null (reading 'getLayer')");
  },
};

describe("map access never crashes (H5)", () => {
  it("answers nothing for a missing, failed or closing map", () => {
    expect(sourceOf(null, "team")).toBeUndefined();
    expect(sourceOf(broken, "team")).toBeUndefined();
    expect(hasLayer(null, "team-dot")).toBe(false);
    expect(hasLayer(broken, "team-dot")).toBe(false);
    // So "Show on map" and Session's updates do nothing rather than throw.
    expect(() => sourceOf(broken, "places")?.setData({ type: "FeatureCollection", features: [] })).not.toThrow();
  });

  it("works as normal on a ready map", () => {
    let data: unknown = null;
    const ready = { getSource: () => ({ setData: (d: unknown) => (data = d) }), getLayer: () => ({}) };
    sourceOf(ready, "team")?.setData({ type: "FeatureCollection", features: [] });
    expect(data).toEqual({ type: "FeatureCollection", features: [] });
    expect(hasLayer(ready, "team-dot")).toBe(true);
  });
});
