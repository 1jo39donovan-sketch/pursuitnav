import { describe, expect, it } from "vitest";

import { pointsKey, routesKey } from "../useMapData";

describe("map layer keys", () => {
  const shape: [number, number][] = [
    [-0.1, 51.5],
    [-0.11, 51.51],
  ];
  it("stay the same for the same routes in new arrays", () => {
    expect(routesKey([{ id: "nav", shape, color: "#3d8bff" }])).toBe(
      routesKey([{ id: "nav", shape: shape.map((p) => [...p] as [number, number]), color: "#3d8bff" }]),
    );
    expect(pointsKey([[-0.1, 51.5]])).toBe(pointsKey([[-0.1, 51.5]]));
  });
  it("change when what's drawn changes", () => {
    const a = routesKey([{ id: "nav", shape, color: "#3d8bff" }]);
    expect(routesKey([{ id: "nav", shape, color: "#ffb627" }])).not.toBe(a);
    expect(routesKey([{ id: "nav", shape: [...shape, [-0.12, 51.52]], color: "#3d8bff" }])).not.toBe(a);
    expect(pointsKey([[-0.1, 51.5]])).not.toBe(pointsKey([[-0.1, 51.6]]));
    expect(pointsKey(undefined)).toBe(pointsKey([]));
  });
});
