import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/app.js";
import type { ServerConfig } from "../../src/config.js";
import { EVIDENCE_MIN_PHONES } from "../../src/pages.js";
import { UsageStore } from "../../src/usage.js";
import { POLICE } from "../../src/costing.js";
import type { LngLat } from "../../src/geo.js";
import type { Route, Router } from "../../src/valhalla.js";

const DAY = 86_400_000;
const MON = Date.parse("2026-10-19T12:00:00Z");
const phone = (i: number) => i.toString(16).padStart(32, "0");

describe("evidence counts", () => {
  it("show a week's counts only with enough phones", () => {
    const usage = new UsageStore(":memory:", () => MON);
    for (let i = 1; i < EVIDENCE_MIN_PHONES; i++) usage.addEvidence(phone(i), { navigation_sessions: 2 });
    usage.addEvidence(phone(1), { navigation_sessions: 1 });
    expect(usage.evidence(1)).toEqual([{ week: "2026-10-19", phones: EVIDENCE_MIN_PHONES - 1, counts: null }]);
    usage.addEvidence(phone(99), {});
    expect(usage.evidence(1)[0]).toMatchObject({ phones: EVIDENCE_MIN_PHONES, counts: { navigation_sessions: 19 } });
  });

  it("drop the week's hashes once it's over, keeping the totals", () => {
    let t = MON;
    const usage = new UsageStore(":memory:", () => t);
    for (let i = 0; i < EVIDENCE_MIN_PHONES; i++) usage.addEvidence(phone(i), { emers_sent: 1 });
    t = MON + 7 * DAY;
    expect(usage.evidence(2)[1]).toMatchObject({ phones: EVIDENCE_MIN_PHONES, counts: { emers_sent: EVIDENCE_MIN_PHONES } });
    expect(usage.held()).toMatchObject({ salts: 0 });
  });

  it("ignore anything without a phone's ID", () => {
    const usage = new UsageStore(":memory:", () => MON);
    usage.addEvidence(undefined, { emers_sent: 1 });
    expect(usage.evidence(1)[0]!.phones).toBe(0);
  });
});

describe("evidence API", () => {
  const route: Route = { durationS: 600, distanceM: 500, shape: [[-0.1, 51.5], [-0.11, 51.51]], maneuvers: [] };
  const router: Router = { route: async () => route, traceEdges: async () => [] };
  const config = {
    bounds: [-1, 51, 1, 52], placesFile: "/nonexistent", minSavingSeconds: 30, minSavingFraction: 0.05,
    restrictionCheckBudget: 10, statsToken: "s3cret",
  } as unknown as ServerConfig;
  const setup = () => {
    const usage = new UsageStore();
    return { usage, app: buildApp(config, router, undefined, undefined, undefined, undefined, undefined, usage) };
  };

  it("keeps ordinary counts out of the evidence", async () => {
    const { usage, app } = setup();
    const post = (i: number, payload: object) =>
      app.inject({ method: "POST", url: "/v1/usage", headers: { "x-install-id": phone(i) }, payload });
    for (let i = 0; i < EVIDENCE_MIN_PHONES; i++) await post(i, { events: { navigation: 5 }, evidence: { navigation: 1 } });
    await post(50, { events: { navigation: 7 } });
    expect(usage.evidence(1)[0]).toMatchObject({ phones: EVIDENCE_MIN_PHONES, counts: { navigation_sessions: EVIDENCE_MIN_PHONES } });
    expect(usage.stats(1).days[0]!.counts.navigation_sessions).toBe(57);
  });

  it("counts a compared route once, not the quick one or one asked for before the tap", async () => {
    const { usage, app } = setup();
    const trip = { from: { lat: 51.5, lng: -0.1 }, to: { lat: 51.51, lng: -0.11 } };
    for (const extra of [{ standardOnly: true }, { prefetch: true }, {}])
      expect((await app.inject({ method: "POST", url: "/v1/routes", headers: { "x-app-version": "1.0.0" }, payload: { ...trip, ...extra } })).statusCode).toBe(200);
    // Both routes take the same time here, so there's no blue-light one to compare.
    expect(usage.stats(1).days[0]!.counts).toMatchObject({ app_compared: 1, app_blue_offered: 0, app_standard_s: 0 });
  });

  it("adds up both routes' estimates when a blue-light route is quicker", async () => {
    // Ten 100 m edges north, each needing a car to detour: blue light 100 s, standard 200 s.
    const shape: LngLat[] = Array.from({ length: 11 }, (_, i) => [0, 51.1 + i * 0.0009]);
    const quicker: Router = {
      route: async (req) => ({
        durationS: req.distanceOnly ? 0 : req.costing === POLICE ? 100 : 200,
        distanceM: req.distanceOnly ? 1e6 : 1000,
        shape,
        maneuvers: [],
      }),
      traceEdges: async () =>
        shape.slice(1).map((_, i) => ({ names: [`Road ${i}`], beginShapeIndex: i, endShapeIndex: i + 1, beginHeading: 0, endHeading: 0 })),
    };
    const usage = new UsageStore();
    const app = buildApp(config, quicker, undefined, undefined, undefined, undefined, undefined, usage);
    const res = await app.inject({ method: "POST", url: "/v1/routes", headers: { "x-app-version": "1.0.0" }, payload: { from: { lat: 51.1, lng: 0 }, to: { lat: 51.109, lng: 0 } } });
    expect(res.json().police).not.toBeNull();
    expect(usage.stats(1).days[0]!.counts).toMatchObject({ app_compared: 1, app_blue_offered: 1, app_standard_s: 200, app_blue_s: 100 });
  });
});
