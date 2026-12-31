import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/app.js";
import type { ServerConfig } from "../../src/config.js";
import { AREA_MIN_PHONES, EVIDENCE_MIN_PHONES } from "../../src/pages.js";
import { UsageStore } from "../../src/usage.js";
import { choose, graph, graphCsv, graphFile, graphPage, graphSvg, MEASURES, type Group, type MeasureName } from "../../src/usageGraph.js";
import type { Router } from "../../src/valhalla.js";

const DAY = 86_400_000;
const THU = Date.parse("2027-01-14T12:00:00Z");
const phone = (i: number) => i.toString(16).padStart(32, "0");
const values = (g: { rows: { value: number | null }[] }) => g.rows.map((r) => r.value);

function filled() {
  let t = THU - 8 * DAY; // the Wednesday before
  const usage = new UsageStore(":memory:", () => t);
  for (let i = 0; i < 2; i++) usage.seen(phone(i), "1.0.0");
  usage.add("emers_sent", 1);
  t = THU;
  for (let i = 0; i < AREA_MIN_PHONES; i++) {
    usage.seen(phone(i), "1.0.0");
    usage.addUsed(phone(i), "route", { Islington: 2 });
    usage.addUsed(phone(i), "platform", { ios: 1 });
  }
  usage.addUsed(phone(0), "route", { Camden: 5 });
  usage.addUsed(phone(0), "filter", { Camden: 1 });
  usage.add("emers_sent", 4);
  usage.add("routes_asked", 11);
  return usage;
}
const every = (Object.keys(MEASURES) as MeasureName[]).flatMap((show) =>
  (MEASURES[show].by as readonly Group[]).map((by) => choose({ show, by })),
);

describe("make a graph", () => {
  it("groups by day and by week", () => {
    const usage = filled();
    expect(values(graph(usage, choose({ show: "emers", by: "day", span: "14" }))).slice(-9)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 4]);
    expect(values(graph(usage, choose({ show: "emers", by: "week", span: "4" }))).slice(-2)).toEqual([1, 4]);
    // Different devices in the week, not the days added up.
    expect(values(graph(usage, choose({ show: "devices", by: "week", span: "4" }))).slice(-2)).toEqual([2, 3]);
    expect(values(graph(usage, choose({ show: "routes", by: "borough" })))).toEqual([6, 5]);
  });

  it("never names a borough with too few devices, in any graph or download", () => {
    const usage = filled();
    for (const c of every) {
      const g = graph(usage, c);
      for (const out of [graphPage(g), graphCsv(g), graphSvg(g, true)]) expect(out, JSON.stringify(c)).not.toContain("Camden");
    }
    expect(graphCsv(graph(usage, choose({ show: "routes", by: "borough" })))).toContain("Boroughs with too few devices");
  });

  it("has no EMERs by borough, feature or device, however it's asked", () => {
    for (const show of Object.keys(MEASURES).filter((m) => /emer/i.test(m)))
      for (const by of ["borough", "area", "platform", "feature"]) expect(["day", "week"]).toContain(choose({ show, by }).by);
  });

  it("says on every row, and in the file's name, who may see it", () => {
    const usage = filled();
    for (const c of every) {
      const g = graph(usage, c);
      const [words, name] = g.audience === "own" ? ["Not to be shown to others", "opsvale-only"] : ["Can be shown to others", "can-be-shared"];
      const rows = graphCsv(g).trim().split("\r\n").slice(1);
      for (const row of rows) expect(row).toContain(words);
      expect(graphSvg(g, true)).toContain(words);
      expect(graphFile(g)).toContain(name);
    }
    // What the app reports is only for improving BlueRoute (PECR), unless the person agreed.
    const mayBeShown = Object.entries(MEASURES).filter(([, m]) => m.audience === "shared").map(([k]) => k);
    expect(mayBeShown).toEqual(["compared", "quicker", "failed", "serverErrors", "alerts", "alertsRefused", "agreedDevices", "agreedDrives", "agreedEmers"]);
  });

  it("hides a week of agreed counts with too few devices", () => {
    const usage = new UsageStore(":memory:", () => THU);
    for (let i = 1; i < EVIDENCE_MIN_PHONES; i++) usage.addEvidence(phone(i), { navigation_sessions: 1 });
    expect(values(graph(usage, choose({ show: "agreedDrives" }))).at(-1)).toBeNull();
    usage.addEvidence(phone(50), { navigation_sessions: 1 });
    expect(values(graph(usage, choose({ show: "agreedDrives" }))).at(-1)).toBe(EVIDENCE_MIN_PHONES);
  });

  it("draws every choice, with nothing in it yet too", () => {
    for (const usage of [filled(), new UsageStore(":memory:", () => THU)])
      for (const c of every) for (const big of [false, true]) expect(graphSvg(graph(usage, c), big)).not.toMatch(/NaN|undefined|Infinity/);
  });

  it("needs the password for the page, the script and both downloads, and ignores nonsense", async () => {
    const config = { bounds: [-1, 51, 1, 52], placesFile: "/nonexistent", statsToken: "s3cret" } as unknown as ServerConfig;
    const app = buildApp(config, {} as Router, undefined, undefined, undefined, undefined, undefined, filled());
    const authorization = `Basic ${Buffer.from(":s3cret").toString("base64")}`;
    for (const url of ["/usage/graph", "/usage/graph.js", "/usage/graph.csv", "/usage/graph.svg"]) {
      expect((await app.inject({ url })).statusCode).toBe(401);
      expect((await app.inject({ url, headers: { authorization } })).statusCode).toBe(200);
    }
    const odd = await app.inject({ url: '/usage/graph?show=constructor&by="><script>&span=99999&show=devices', headers: { authorization } });
    expect(odd.statusCode).toBe(200);
    expect(odd.body).not.toContain('"><script>');
    const file = await app.inject({ url: "/usage/graph.csv?show=emers&by=week", headers: { authorization } });
    expect(file.headers["content-disposition"]).toMatch(/^attachment; filename="blueroute-emers-by-week-[\d-]+-opsvale-only\.csv"$/);
  });
});
