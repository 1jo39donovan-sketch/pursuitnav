import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/app.js";
import { BOROUGH_NAMES } from "../../src/boroughs.js";
import type { ServerConfig } from "../../src/config.js";
import { FEATURES, METRICS, SETTINGS, UsageStore } from "../../src/usage.js";
import { usageExport } from "../../src/usageExport.js";
import type { Router } from "../../src/valhalla.js";

const DAY = 86_400_000;
const START = Date.parse("2027-01-04T12:00:00Z"); // a Monday
const phone = (i: number) => i.toString(16).padStart(32, "0");
const section = (text: string, title: string) => text.split("\n## ").find((s) => s.startsWith(title))!;

describe("full export", () => {
  it("has the whole history, and says who may see each part", () => {
    let t = START;
    const usage = new UsageStore(":memory:", () => t);
    usage.seen(phone(1), "1.0.0");
    usage.add("routes_asked", 7);
    usage.add("server_errors", 2);
    t += 100 * DAY;
    for (let i = 0; i < 3; i++) {
      usage.seen(phone(i), "1.1.0");
      usage.addUsed(phone(i), "feature", { nearest: 2 });
      usage.addUsed(phone(i), "route", { Islington: 1 });
      usage.addRegular(phone(i), "ios", [{ period: "2027-04", uses: 1 }]);
    }
    usage.addUsed(phone(1), "route", { Camden: 5 });
    usage.add("emers_sent", 4);
    usage.addEvidence(phone(1), { emers_sent: 4 });
    const text = usageExport(usage, t);
    expect(text).toContain("Covers 2027-01-04 to 2027-04-14");
    expect(section(text, "Each day")).toMatch(/\nday,devices,versions,routes_asked,emers_sent\n2027-01-04,1,1\.0\.0:1,7,\n2027-04-14,3,1\.1\.0:3,,4(\n|$)/);
    expect(section(text, "Real users")).toContain("\n2027-04,,3,,");
    expect(section(text, "Features used")).toContain("\n2027-04-12,nearest 3/6");
    expect(section(text, "Counted by the server (CAN BE SHOWN)")).toContain("\n2027-01-04,2");
    // The same limits as the page: too few devices for Camden, and for the crews who agreed.
    expect(text).not.toContain("Camden");
    expect(section(text, "Boroughs routes went to")).toContain("Islington 3/3; (boroughs with too few devices) ?/5");
    expect(section(text, "Devices that agreed")).toMatch(/\n2027-04-12,1,\?\n$/);
    for (const s of text.split("\n## ").slice(2)) expect(s.split("\n")[0]).toMatch(/\((OWN USE ONLY|CAN BE SHOWN)\)$/);
    expect(usageExport(new UsageStore(":memory:", () => t), t)).not.toMatch(/undefined|NaN/);
  });

  it("stays small after years of busy use", () => {
    let t = START;
    const usage = new UsageStore(":memory:", () => t);
    const many = (names: Iterable<string>) => Object.fromEntries([...names].map((n) => [n, 900]));
    const boroughs = many([...BOROUGH_NAMES].slice(0, 33));
    for (let d = 0; d < 365; d++, t += DAY) {
      for (const m of METRICS) usage.add(m, 12_345);
      usage.seen(phone(1), "1.0.0");
      if (d % 7) continue;
      for (let i = 0; i < 3; i++) {
        usage.addUsed(phone(i), "feature", many(Object.keys(FEATURES)));
        usage.addUsed(phone(i), "setting", many(Object.keys(SETTINGS)));
        usage.addUsed(phone(i), "route", boroughs);
        usage.addUsed(phone(i), "filter", boroughs);
      }
    }
    const size = Buffer.byteLength(usageExport(usage, t));
    expect(size).toBeLessThan(250_000);
  });

  it("needs the password, and downloads under a name that says who it's for", async () => {
    const config = { bounds: [-1, 51, 1, 52], placesFile: "/nonexistent", statsToken: "s3cret" } as unknown as ServerConfig;
    const app = buildApp(config, {} as Router, undefined, undefined, undefined, undefined, undefined, new UsageStore());
    expect((await app.inject({ url: "/usage/export" })).statusCode).toBe(401);
    const res = await app.inject({ url: "/usage/export", headers: { authorization: `Basic ${Buffer.from(":s3cret").toString("base64")}` } });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="blueroute-usage-[\d-]+-opsvale-only\.txt"$/);
  });
});
