import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/app.js";
import type { ServerConfig } from "../../src/config.js";
import { usagePage } from "../../src/privatePages.js";
import { UsageStore } from "../../src/usage.js";
import { choose, graph } from "../../src/usageGraph.js";
import type { Router } from "../../src/valhalla.js";

const DAY = 86_400_000;
const phone = (i: number) => i.toString(16).padStart(32, "0");
const at = (iso: string) => Date.parse(iso);

describe("regular users", () => {
  it("adds up phones and browsers apart, and not a report sent twice", () => {
    let t = at("2027-01-06T12:00:00Z");
    const usage = new UsageStore(":memory:", () => t);
    const used = [{ period: "2027-01-04", uses: 1 }, { period: "2027-01", uses: 1 }];
    for (const who of [1, 2, 3, 1]) usage.addRegular(phone(who), "ios", used);
    usage.addRegular(phone(4), "android", used);
    usage.addRegular(phone(5), "web", used);
    t += DAY;
    for (const who of [1, 1]) usage.addRegular(phone(who), "ios", used.map((p) => ({ ...p, uses: 2 })));
    for (const by of ["week", "month"] as const) {
      expect(usage.regulars(by, 2)[0]).toMatchObject({ known: true, app: { used: 4, back: 1 }, web: { used: 1, back: 0 } });
      expect(usage.regulars(by, 2)[1]!.known).toBe(false);
    }
    // The week over: its hashes go, the totals stay.
    t = at("2027-01-12T12:00:00Z");
    usage.rollup();
    expect(usage.usedHashes()).toEqual([]);
    expect(usage.regulars("week", 2)[1]).toMatchObject({ period: "2027-01-04", app: { used: 4, back: 1 } });
    expect(graph(usage, choose({ show: "regulars", by: "month", span: "3" })).rows.map((r) => r.value)).toEqual([null, null, 1]);
    const html = usagePage(usage.stats(14), 0, [], 0, usage.used(), { week: usage.regulars("week", 4), month: usage.regulars("month", 3) });
    expect(html).toContain("<strong>1</strong> regular app user in January");
  });

  it("takes only this week and month, or one that ended yesterday, from a phone with an ID", () => {
    const usage = new UsageStore(":memory:", () => at("2027-02-01T03:00:00Z")); // a Monday
    const said = ["2027-02-01", "2027-02", "2027-01-25", "2027-01", "2026-12", "2027-01-18", "2027-03"].map((period) => ({ period, uses: 1 }));
    usage.addRegular(phone(1), "ios", said);
    usage.addRegular(undefined, "ios", said);
    usage.addRegular(phone(2), "fridge", said);
    expect(usage.regulars("week", 3).map((p) => p.app.used)).toEqual([1, 1, 0]);
    expect(usage.regulars("month", 3).map((p) => p.app.used)).toEqual([1, 1, 0]);
  });

  it("answers that it has them, and refuses anything malformed", async () => {
    const usage = new UsageStore(":memory:", () => at("2027-01-06T12:00:00Z"));
    const app = buildApp({ bounds: [-1, 51, 1, 52], placesFile: "/nonexistent" } as unknown as ServerConfig, {} as Router, undefined, undefined, undefined, undefined, undefined, usage);
    const send = (regular: unknown) =>
      app.inject({ method: "POST", url: "/v1/usage", headers: { "x-install-id": phone(1), "x-app-version": "1.0.0" }, payload: { events: {}, platform: "ios", regular } });
    expect((await send([{ period: "2027-01", uses: 1 }])).json()).toEqual({ ok: true, regular: true });
    expect(usage.regulars("month", 1)[0]!.app.used).toBe(1);
    for (const bad of [[{ period: "2027-01", uses: 3 }], [{ period: "January", uses: 1 }]]) expect((await send(bad)).statusCode).toBe(400);
  });
});
