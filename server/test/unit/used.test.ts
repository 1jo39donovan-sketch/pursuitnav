import { mkdtempSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/app.js";
import type { ServerConfig } from "../../src/config.js";
import { usagePage } from "../../src/privatePages.js";
import { AREA_MIN_PHONES } from "../../src/pages.js";
import { FEATURES, SETTINGS, UsageStore } from "../../src/usage.js";
import type { Router } from "../../src/valhalla.js";

const DAY = 86_400_000;
const MON = Date.parse("2026-10-19T12:00:00Z");
const phone = (i: number) => i.toString(16).padStart(32, "0");

describe("what's used", () => {
  it("counts phones and times, and names a borough only with enough phones", () => {
    let t = MON;
    const usage = new UsageStore(":memory:", () => t);
    for (let i = 0; i < AREA_MIN_PHONES; i++) usage.addUsed(phone(i), "route", { Islington: 2 });
    usage.addUsed(phone(0), "route", { Camden: 4 });
    usage.addUsed(phone(1), "route", { Hackney: 1 });
    usage.addUsed(phone(0), "filter", { Camden: 1 });
    usage.addUsed(phone(0), "feature", { whereAmI: 1 });
    const wanted = {
      week: "2026-10-19",
      route: { Islington: { phones: 3, times: 6 } },
      filter: {},
      feature: { whereAmI: { phones: 1, times: 1 } },
      otherRoutes: 5,
    };
    expect(usage.used(1)[0]).toMatchObject(wanted);
    expect(Object.keys(usage.used(1)[0]!.route)).toEqual(["Islington"]);
    expect(usagePage(usage.stats(14), 0, [], 0, usage.used())).not.toContain("Camden");
    // The same once the week is over, with every hash and salt gone.
    t = MON + 7 * DAY;
    expect(usage.used(2)[1]).toMatchObject(wanted);
    expect(usage.usedHashes()).toEqual([]);
    expect(usage.held().salts).toBe(0);
    // And running it again changes nothing.
    expect(usage.used(2)[1]).toMatchObject(wanted);
  });

  it("keeps no name of a borough with too few phones once the week is over", () => {
    const file = join(mkdtempSync(join(tmpdir(), "used-")), "usage.sqlite");
    let t = MON;
    const usage = new UsageStore(file, () => t);
    usage.addUsed(phone(0), "route", { Camden: 4 });
    usage.addUsed(phone(0), "filter", { Hackney: 1 });
    t = MON + 7 * DAY;
    usage.rollup();
    usage.close();
    const db = new DatabaseSync(file);
    expect(db.prepare("SELECT kind, name, n FROM used ORDER BY kind").all().map((r) => ({ ...r }))).toEqual([
      { kind: "filter", name: "", n: 1 },
      { kind: "route", name: "", n: 4 },
    ]);
    db.close();
  });

  it("can't link one phone's areas: each has its own hash", () => {
    const usage = new UsageStore(":memory:", () => MON);
    usage.addUsed(phone(7), "route", { Islington: 1, Camden: 1 });
    usage.addUsed(phone(7), "filter", { Islington: 1 });
    usage.addUsed(phone(7), "platform", { ios: 1 });
    expect(new Set(usage.usedHashes()).size).toBe(4);
  });

  it("opens a store from before these tables, keeping its counts", () => {
    const file = join(mkdtempSync(join(tmpdir(), "used-")), "usage.sqlite");
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE counts (day TEXT NOT NULL, metric TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, metric));
      INSERT INTO counts VALUES ('2026-10-19', 'routes_planned', 9), ('2026-10-19', 'timeouts', 9)`);
    old.close();
    const usage = new UsageStore(file, () => MON);
    usage.addUsed(phone(1), "platform", { web: 1 });
    expect(usage.stats(1).days[0]!.counts.timeouts).toBe(9);
    // Routes counted with our own checks in them aren't mixed into the new count.
    expect(usage.stats(1).days[0]!.counts.routes_asked).toBe(0);
    expect(usage.used(1)[0]!.platform).toEqual({ web: { phones: 1, times: 1 } });
    usage.close();
  });
});

describe("what's used, reported", () => {
  const config = { bounds: [-1, 51, 1, 52], placesFile: "/nonexistent", statsToken: "s3cret" } as unknown as ServerConfig;
  const router = { route: async () => null, traceEdges: async () => [] } as unknown as Router;
  const setup = () => {
    const usage = new UsageStore();
    return { usage, app: buildApp(config, router, undefined, undefined, undefined, undefined, undefined, usage) };
  };
  const payload = {
    events: { pursuit: 1, emerSent: 2 },
    platform: "ios",
    used: { feature: { mapTap: 3, madeUp: 1 }, route: { Islington: 1, "10 High Street": 1 }, setting: { voice: 1 } },
  };

  it("takes only names on the lists, and never EMERs by phone", async () => {
    const { usage, app } = setup();
    const res = await app.inject({ method: "POST", url: "/v1/usage", headers: { "x-install-id": phone(1) }, payload });
    expect(res.statusCode).toBe(200);
    expect(usage.used(1)[0]).toMatchObject({
      feature: { mapTap: { phones: 1, times: 3 }, pursuit: { phones: 1, times: 1 } },
      platform: { ios: { phones: 1, times: 1 } },
      setting: { voice: { phones: 1, times: 1 } },
      otherRoutes: 1,
    });
    expect(Object.keys(usage.used(1)[0]!.feature).sort()).toEqual(["mapTap", "pursuit"]);
    expect(usage.stats(1).days[0]!.counts.emers_sent).toBe(2);
    const page = await app.inject({ url: "/usage", headers: { authorization: `Basic ${Buffer.from(":s3cret").toString("base64")}` } });
    expect(page.body).toContain("iPhone app");
    expect(page.body).not.toContain("High Street");
  });

  it("lists every feature and setting the app reports", () => {
    // A name the server doesn't know is dropped without a word, so would look unused.
    const app = readFileSync(new URL("../../../app/src/usage/used.ts", import.meta.url), "utf8");
    const features = [...app.match(/type Feature =([^;]+);/)![1]!.matchAll(/"(\w+)"/g)].map((m) => m[1]!);
    const settings = [...app.match(/ON_OFF[^{]*\{([^}]+)\}/)![1]!.matchAll(/(\w+):/g)].map((m) => m[1]!);
    expect([...features, "pursuit", "message", "locate", "areaSearch"].sort()).toEqual(Object.keys(FEATURES).sort());
    expect([...settings, "satellite"].sort()).toEqual(Object.keys(SETTINGS).sort());
  });

  it("counts none of it without an install ID", async () => {
    const { usage, app } = setup();
    await app.inject({ method: "POST", url: "/v1/usage", payload });
    expect(usage.used(1)[0]).toMatchObject({ feature: {}, platform: {}, setting: {}, otherRoutes: 0 });
  });

  it("still takes a report from an app from before this", async () => {
    const { app } = setup();
    expect((await app.inject({ method: "POST", url: "/v1/usage", headers: { "x-install-id": phone(1) }, payload: { events: { open: 1 } } })).statusCode).toBe(200);
  });
});
