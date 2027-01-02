import { describe, expect, it } from "vitest";
import { distanceM, fenceRound, type LngLat } from "../../src/geo.js";
import { detectRestrictions } from "../../src/restrictions.js";
import { ValhallaError, type Route, type RouteRequest, type Router, type TraceEdge } from "../../src/valhalla.js";

/** Is a point inside a ring (even-odd rule)? */
function inside([x, y]: LngLat, ring: LngLat[]): boolean {
  let within = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) within = !within;
  }
  return within;
}

const A: LngLat = [-0.08, 51.515];
const B: LngLat = [-0.079, 51.519];

describe("fenceRound", () => {
  const ring = fenceRound([A, B], 600);

  it("is closed, and leaves the points and the roads near them alone", () => {
    expect(ring[0]).toEqual(ring.at(-1));
    for (const p of [A, B, [-0.0795, 51.517] as LngLat]) {
      expect(inside(p, ring)).toBe(false);
      for (const q of ring) expect(distanceM(p, q)).toBeGreaterThan(590);
    }
  });

  it("blocks the way out on every side", () => {
    const m = 630; // in the middle of the 60 m band
    const dLat = m / 111_195;
    const dLng = dLat / Math.cos((51.519 * Math.PI) / 180);
    for (const p of [[-0.0795, 51.515 - dLat], [-0.0795, 51.519 + dLat], [-0.08 - dLng, 51.517], [-0.079 + dLng, 51.517]] as LngLat[]) {
      expect(inside(p, ring)).toBe(true);
    }
  });
});

describe("detectRestrictions: fencing its checks", () => {
  const shape: LngLat[] = [0, 1, 2, 3, 4].map((i) => [-0.08, 51.515 + i * 0.001]);
  const edges = [0, 1, 2, 3].map((i) => ({
    names: [`Road ${i}`], beginShapeIndex: i, endShapeIndex: i + 1, beginHeading: 0, endHeading: 0,
  })) as unknown as TraceEdge[];
  const busRoad = [51.517, 51.518]; // Road 2

  function router(asked: RouteRequest[], refuse: (req: RouteRequest) => ValhallaError | null = () => null): Router {
    return {
      async route(req) {
        asked.push(req);
        const refused = refuse(req);
        if (refused) throw refused;
        const [from, to] = [req.from.point[1], req.to.point[1]];
        if (from < busRoad[1]! && to > busRoad[0]!) throw new ValhallaError("No path could be found for input", 400, 442);
        // Against the flow: no way either, so it's a bus-only road and not a one-way street.
        if (from > to) throw new ValhallaError("No path could be found for input", 400, 442);
        return { distanceM: distanceM(req.from.point, req.to.point) } as Route;
      },
      async traceEdges() {
        return edges;
      },
    };
  }

  it("fences the checks only once one has found no way through", async () => {
    const asked: RouteRequest[] = [];
    const { restrictions } = await detectRestrictions(router(asked), shape, edges, 150);
    expect(restrictions.map((r) => r.description)).toEqual(["Bus-only section: Road 2"]);
    expect(asked[0]!.avoidAreas).toBeUndefined();
    expect(asked.length).toBeGreaterThan(3);
    for (const req of asked.slice(1)) expect(req.avoidAreas).toHaveLength(1);
  });

  it("asks again without the fence if the routing engine refuses it", async () => {
    const asked: RouteRequest[] = [];
    const refuse = (req: RouteRequest) => (req.avoidAreas ? new ValhallaError("Exceeded max circumference", 400, 167) : null);
    const { restrictions } = await detectRestrictions(router(asked, refuse), shape, edges, 150);
    expect(restrictions.map((r) => r.description)).toEqual(["Bus-only section: Road 2"]);
  });
});
