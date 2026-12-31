import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/app.js";
import type { ServerConfig } from "../../src/config.js";
import { deleteKey, REPORTS_PER_HOUR } from "../../src/problemRoutes.js";
import { KEEP_DAYS } from "../../src/pages.js";
import { ProblemStore, type NewProblem } from "../../src/problems.js";
import { UsageStore } from "../../src/usage.js";
import type { Router } from "../../src/valhalla.js";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-31T12:00:00Z");
const report: NewProblem = { kind: "route", text: "Sent me round twice", version: "1.0.0 abc1234", platform: "ios" };

describe("ProblemStore", () => {
  it("keeps what was sent and the day, and nothing about who", () => {
    const store = new ProblemStore(":memory:", () => NOW);
    store.add({ ...report, error: "BR-3F9A" });
    expect(store.list()).toEqual([{ id: 1, day: "2026-12-31", ...report, error: "BR-3F9A" }]);
  });

  it("deletes a report after 90 days", () => {
    let t = NOW;
    const store = new ProblemStore(":memory:", () => t);
    store.add(report);
    t = NOW + (KEEP_DAYS - 1) * DAY;
    expect(store.list()).toHaveLength(1);
    t = NOW + KEEP_DAYS * DAY;
    expect(store.list()).toHaveLength(0);
  });

  it("stops at its limit", () => {
    const store = new ProblemStore(":memory:", () => NOW, 1);
    expect(store.add(report)).toBe(true);
    expect(store.add(report)).toBe(false);
  });
});

describe("problem reports API", () => {
  const TOKEN = "s3cret";
  const setup = (statsToken: string | undefined = TOKEN) => {
    const problems = new ProblemStore();
    const usage = new UsageStore();
    const app = buildApp(
      { bounds: [-1, 51, 1, 52], placesFile: "/nonexistent", statsToken } as unknown as ServerConfig,
      {} as Router,
      undefined, undefined, undefined, undefined, undefined, usage, undefined, undefined, undefined, undefined, problems,
    );
    const send = (payload: object, remoteAddress = "203.0.113.1") =>
      app.inject({ method: "POST", url: "/v1/problems", payload, remoteAddress, headers: { "x-install-id": "a".repeat(32) } });
    return { app, problems, usage, send };
  };
  const auth = { authorization: `Basic ${Buffer.from(`josh:${TOKEN}`).toString("base64")}` };

  it("takes a report without the install ID it came with", async () => {
    const { problems, usage, send } = setup();
    expect((await send(report)).statusCode).toBe(200);
    expect(JSON.stringify(problems.list())).not.toContain("aaaa");
    expect(usage.stats(1).days[0]!.counts.problem_reports).toBe(1);
  });

  it("refuses the wrong shape, too long a text and nothing but spaces", async () => {
    const { problems, send } = setup();
    for (const bad of [{ kind: "nope" }, { text: "x".repeat(501) }, { text: " \n " }, { error: "<b>" }, { version: "<b>" }, { platform: "tv" }]) {
      expect((await send({ ...report, ...bad })).statusCode).toBe(400);
    }
    expect(problems.size()).toBe(0);
  });

  it("limits one address, and not the next", async () => {
    const { send } = setup();
    for (let i = 0; i < REPORTS_PER_HOUR; i++) expect((await send(report)).statusCode).toBe(200);
    expect((await send(report)).statusCode).toBe(429);
    expect((await send(report, "203.0.113.2")).statusCode).toBe(200);
  });

  it("shows them only with the password, with what was typed as plain text", async () => {
    const { app, send } = setup();
    await send({ ...report, text: "<script>alert(1)</script>\u202e" });
    expect((await app.inject({ url: "/problems" })).statusCode).toBe(401);
    const page = await app.inject({ url: "/problems", headers: auth });
    expect(page.statusCode).toBe(200);
    expect(page.body).not.toContain("<script");
    expect(page.body).toContain("&#60;script&#62;");
    expect(page.body).not.toContain("\u202e");
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(page.headers["cache-control"]).toBe("no-store");
  });

  it("deletes one only with the password and the page's own key", async () => {
    const { app, problems, send } = setup();
    await send(report);
    const del = (key: string, headers = {}) =>
      app.inject({
        method: "POST",
        url: "/problems/1/delete",
        payload: `key=${key}`,
        headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
      });
    expect((await del(deleteKey(1, TOKEN))).statusCode).toBe(401);
    expect((await del("", auth)).statusCode).toBe(403);
    expect((await del(deleteKey(2, TOKEN), auth)).statusCode).toBe(403);
    expect(problems.size()).toBe(1);
    expect((await del(deleteKey(1, TOKEN), auth)).statusCode).toBe(303);
    expect(problems.size()).toBe(0);
  });

  it("is off when nobody could read them (no STATS_TOKEN)", async () => {
    const { app, send, problems } = setup("");
    expect((await send(report)).statusCode).toBe(404);
    expect((await app.inject({ url: "/problems", headers: auth })).statusCode).toBe(404);
    expect(problems.size()).toBe(0);
  });
});
