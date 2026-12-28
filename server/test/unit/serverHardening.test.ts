// Server fixes from the review of 27 Dec 2026 (PR C): the rate limit can't be
// dodged with a made-up header, counting can't fail a request, a failed
// blue-light search keeps the standard route, and Pursuit never names a road
// the car has left.
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildApp } from "../../src/app.js";
import type { ServerConfig } from "../../src/config.js";
import { POLICE } from "../../src/costing.js";
import type { LngLat } from "../../src/geo.js";
import { planRoutes } from "../../src/plan.js";
import { pursuitInfo } from "../../src/pursuit.js";
import { MAX_TRACKED, RateLimiter } from "../../src/rateLimit.js";
import type { UsageStore } from "../../src/usage.js";
import { ValhallaClient, type LocatedEdge, type Matcher, type Route, type RouteRequest, type Router, type TraceEdge } from "../../src/valhalla.js";

afterEach(() => vi.unstubAllGlobals());

const router: Router = { route: async () => ({}) as never, traceEdges: async () => [] };
const config = (extra: Partial<ServerConfig> = {}) =>
  ({ bounds: [-1, 51, 1, 52], placesFile: "/nonexistent", ...extra }) as unknown as ServerConfig;

describe("rate limit", () => {
  it("can't be dodged with a different cf-connecting-ip on each request", async () => {
    const app = buildApp(config({ rateLimitPerMinute: 3 }), router);
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({ method: "GET", url: "/privacy", headers: { "cf-connecting-ip": `203.0.113.${i}` } });
      codes.push(res.statusCode);
    }
    expect(codes.slice(0, 3).every((c) => c !== 429)).toBe(true);
    expect(codes.slice(3)).toEqual([429, 429]);
    await app.close();
  });

  it("forgets the oldest addresses rather than growing without end", () => {
    const limiter = new RateLimiter(100, () => 0);
    for (let i = 0; i < MAX_TRACKED + 5000; i++) limiter.allow(`a${i}`);
    expect((limiter as unknown as { counts: Map<string, unknown> }).counts.size).toBeLessThanOrEqual(MAX_TRACKED + 1);
  });
});

describe("usage counting", () => {
  it("never fails the request when the usage database fails", async () => {
    const broken = {
      seen: () => {
        throw new Error("database is locked");
      },
      add: () => {
        throw new Error("database is locked");
      },
    } as unknown as UsageStore;
    const app = buildApp(config(), router, undefined, undefined, undefined, undefined, undefined, broken);
    const res = await app.inject({ method: "GET", url: "/privacy", headers: { "x-install-id": "test" } });
    expect(res.statusCode).toBe(200);
    await app.close();
  });
});

describe("a failed blue-light search", () => {
  const shape: LngLat[] = Array.from({ length: 11 }, (_, i) => [0, 51 + i * 0.0009]);
  const edges: TraceEdge[] = Array.from({ length: 10 }, (_, i) => ({
    names: [`Road ${i}`],
    beginShapeIndex: i,
    endShapeIndex: i + 1,
    beginHeading: 0,
    endHeading: 0,
  }));
  const route = (durationS: number): Route => ({ durationS, distanceM: 1000, shape, maneuvers: [] });
  const options = { minSavingSeconds: 30, minSavingFraction: 0.05, restrictionCheckBudget: 150 };

  it("keeps the standard route and says the check failed", async () => {
    const failing: Router = {
      async route(req: RouteRequest) {
        if (req.costing === POLICE) throw new Error("routing engine busy");
        return req.distanceOnly ? { ...route(0), distanceM: 1 } : route(200);
      },
      async traceEdges() {
        return edges;
      },
    };
    const plan = await planRoutes(failing, shape[0]!, shape[10]!, options);
    expect(plan.standard.durationS).toBe(200);
    expect(plan.police).toBeNull();
    expect(plan.noPoliceReason).toBe("check-failed");
  });
});

describe("Pursuit never names a road the car has left (finding 8)", () => {
  it("gives no matched road when the newest point is off every road", async () => {
    vi.stubGlobal("fetch", async () =>
      new Response(
        JSON.stringify({
          edges: [{ names: ["Holloway Road"], speed_limit: 48 }],
          matched_points: [
            { type: "matched", edge_index: 0 },
            { type: "unmatched" },
          ],
        }),
      ),
    );
    const road = await new ValhallaClient("http://valhalla").matchRoad([
      [-0.12, 51.55],
      [-0.121, 51.551],
    ]);
    expect(road).toBeNull();
  });

  const edge = (names: string[], heading: number): LocatedEdge => ({
    names,
    heading,
    percentAlong: 0.5,
    lengthM: 100,
    shape: [
      [-0.12, 51.55],
      [-0.12 + 0.001 * Math.sin((heading * Math.PI) / 180), 51.55 + 0.001 * Math.cos((heading * Math.PI) / 180)],
    ],
    car: true,
    use: "road",
  });

  it("takes no direction from GPS jitter when the car is stopped", async () => {
    const asked: (number | undefined)[] = [];
    const matcher: Matcher = {
      matchRoad: async () => null,
      locate: async (_p, heading) => {
        asked.push(heading);
        return [];
      },
    };
    // Three fixes within 3 m of each other: stopped.
    await pursuitInfo(matcher, [
      [-0.12, 51.55],
      [-0.12002, 51.55001],
      [-0.12001, 51.55002],
    ]);
    expect(asked.every((h) => h === undefined)).toBe(true);
  });

  it("stays on the matched road when another road under the car runs the same way", async () => {
    const matcher: Matcher = {
      matchRoad: async () => ({ names: ["Holloway Road"], speedLimitKph: 48 }),
      locate: async () => [edge(["Side Street"], 0), edge(["Holloway Road"], 10)],
    };
    const info = await pursuitInfo(matcher, [[-0.12, 51.55], [-0.12, 51.5502]], 0);
    expect(info.road).toBe("Holloway Road");
    expect(info.roadShape).not.toBeNull();
  });
});
