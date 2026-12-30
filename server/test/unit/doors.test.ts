import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/app.js";
import { BoroughLookup } from "../../src/boroughArea.js";
import type { ServerConfig } from "../../src/config.js";
import { DoorStore, doorNumber, GONE_DAYS, PENDING_DAYS, streetsAt } from "../../src/doors.js";
import { NominatimClient } from "../../src/nominatim.js";
import { network } from "../../src/rateLimit.js";
import type { Matcher, Router } from "../../src/valhalla.js";

const A = "a".repeat(32);
const B = "b".repeat(32);
const AT = { lat: 51.5353, lng: -0.1008 };
const DAY = 86_400_000;

describe("door numbers", () => {
  it("takes numbers, letters after them and ranges, and nothing else", () => {
    expect(["14", " 14a ", "12–16", "101-148"].map(doorNumber)).toEqual(["14", "14A", "12-16", "101-148"]);
    for (const bad of ["", "0", "Bob", "14 Bob lives here", "12345", "14-", "<b>1</b>"]) expect(doorNumber(bad)).toBeNull();
  });

  it("shows a number only once a second person adds the same one", () => {
    const s = new DoorStore();
    expect(s.add(AT.lat, AT.lng, "14", "Devonia Road", A)).toEqual({ state: "pending" });
    expect(s.add(AT.lat, AT.lng, "14", "Devonia Road", A)).toEqual({ state: "pending" });
    expect(s.add(AT.lat, AT.lng, "16", "Devonia Road", B)).toEqual({ state: "pending" });
    expect(s.confirmed()).toEqual([]);
    expect(s.add(AT.lat, AT.lng, "14", "Devonia Road", B)).toEqual({ state: "confirmed" });
    expect(s.confirmed()).toMatchObject([{ ...AT, number: "14", road: "Devonia Road" }]);
  });

  it("doesn't let a different number replace a confirmed one, or join up doors on other streets or further off", () => {
    const s = new DoorStore();
    s.add(AT.lat, AT.lng, "14", "Devonia Road", A);
    expect(s.add(AT.lat, AT.lng, "14", "Noel Road", B)).toEqual({ state: "pending" });
    expect(s.add(AT.lat + 0.0003, AT.lng, "14", "Devonia Road", B)).toEqual({ state: "pending" });
    s.add(AT.lat, AT.lng, "14", "Devonia Road", B);
    expect(s.add(AT.lat, AT.lng, "20", "Devonia Road", B)).toEqual({ state: "taken", number: "14" });
    // The house next door, 5 m along, is its own.
    expect(s.add(AT.lat, AT.lng + 0.00008, "16", "Devonia Road", B)).toEqual({ state: "pending" });
  });

  it("keeps nothing about who or when once confirmed, and scrambles the key differently each time", () => {
    const s = new DoorStore();
    const rows = () => (s as unknown as { db: { prepare(q: string): { all(): Record<string, unknown>[] } } }).db.prepare("SELECT * FROM doors").all();
    s.add(AT.lat, AT.lng, "14", "Devonia Road", A);
    s.add(AT.lat, AT.lng + 0.0001, "16", "Devonia Road", A);
    expect(JSON.stringify(rows())).not.toContain(A);
    expect(new Set(rows().map((r) => r.by)).size).toBe(2);
    s.add(AT.lat, AT.lng, "14", "Devonia Road", B);
    expect(rows().find((r) => r.state === "confirmed")).toMatchObject({ salt: null, by: null, day: null });
  });

  it("deletes a number nobody confirms in time", () => {
    let now = 1000 * DAY;
    const s = new DoorStore(":memory:", () => now);
    s.add(AT.lat, AT.lng, "14", "Devonia Road", A);
    now += (PENDING_DAYS + 1) * DAY;
    expect(s.add(AT.lat, AT.lng, "14", "Devonia Road", B)).toEqual({ state: "pending" });
  });

  it("takes a wrong number off until two people add one again, and gives way to the map's own", async () => {
    const s = new DoorStore();
    const both = () => [A, B].map((by) => s.add(AT.lat, AT.lng, "14", "Devonia Road", by).state);
    expect(both()).toEqual(["pending", "confirmed"]);
    const before = s.etag;
    expect(s.wrong(s.confirmed()[0]!.id)).toBe(true);
    expect(s.confirmed()).toEqual([]);
    expect(s.etag).not.toBe(before);
    expect(both()).toEqual(["pending", "confirmed"]);
    await s.recheck(async () => null);
    expect(s.confirmed()).toHaveLength(1);
    await s.recheck(async () => "15");
    expect(s.confirmed()).toEqual([]);
  });
});

describe("the daily copy", () => {
  it("puts numbers back on a fresh server, and never brings back one taken off", () => {
    const s = new DoorStore();
    for (const by of [A, B]) s.add(AT.lat, AT.lng, "14", "Devonia Road", by);
    const copy = JSON.parse(JSON.stringify({ doors: s.confirmed() }));
    const fresh = new DoorStore();
    expect(fresh.restore(copy)).toBe(1);
    expect(fresh.confirmed()).toEqual(s.confirmed());
    s.wrong(copy.doors[0].id);
    expect(s.restore(copy)).toBe(0);
    expect(s.confirmed()).toEqual([]);
  });

  it("forgets one taken off only after the copies that have it are gone", () => {
    let now = 1000 * DAY;
    const s = new DoorStore(":memory:", () => now);
    for (const by of [A, B]) s.add(AT.lat, AT.lng, "14", "Devonia Road", by);
    const copy = { doors: s.confirmed() };
    s.wrong(copy.doors[0]!.id);
    now += GONE_DAYS * DAY;
    s.expire();
    expect(s.restore(copy)).toBe(0);
    now += DAY;
    s.expire();
    expect(s.restore(copy)).toBe(1);
  });

  it("refuses a damaged copy whole", () => {
    const s = new DoorStore();
    expect(() => s.restore({ error: "down" })).toThrow();
    expect(() => s.restore({ doors: [{ id: "0".repeat(16), ...AT, number: "Bob", road: "Devonia Road" }] })).toThrow("damaged");
    const ok = { id: "0".repeat(16), ...AT, number: "14", road: "Devonia Road" };
    expect(() => s.restore({ doors: [{ ...ok, lat: 0 }] })).toThrow("damaged");
    expect(() => s.restore({ doors: [{ ...ok, road: "<b>Devonia</b>" }] })).toThrow("damaged");
    expect(s.confirmed()).toEqual([]);
  });
});

const config = { bounds: [-0.8, 50.8, 1.6, 52.2] } as unknown as ServerConfig;
type DoorAt = (lat: number, lng: number) => Promise<{ number: string | null; road: string | null }>;
const matcher = { locate: async () => [{ names: ["Grantbridge Street"] }, { names: ["A1"] }] } as unknown as Matcher;
const store = new DoorStore();
const [A1, B1] = [store.newCode(), store.newCode()];
const app = (at?: DoorAt) =>
  buildApp(config, {} as Router, undefined, matcher, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    at && { store, at });
const post = (a: ReturnType<typeof app>, payload: object, url = "/v1/doors") => a.inject({ method: "POST", url, payload: url === "/v1/doors" ? { road: "Devonia Road", ...payload } : payload });

describe("/v1/doors", () => {
  const gap: DoorAt = async () => ({ number: null, road: "Devonia Road" });

  it("adds, confirms, shares and removes a number", async () => {
    const a = app(gap);
    expect((await post(a, { ...AT, number: "14a", code: A1 })).json()).toEqual({ state: "pending" });
    const empty = await a.inject({ url: "/v1/doors" });
    expect(empty.json().doors).toEqual([]);
    expect((await post(a, { ...AT, number: "14A", code: B1 })).json()).toEqual({ state: "confirmed" });
    const list = await a.inject({ url: "/v1/doors", headers: { "if-none-match": empty.headers.etag as string } });
    expect(list.json().licence).toContain("ODbL");
    expect(Object.keys(list.json().doors[0]).sort()).toEqual(["id", "lat", "lng", "number", "road"]);
    expect((await a.inject({ url: "/v1/doors", headers: { "if-none-match": list.headers.etag as string } })).statusCode).toBe(304);
    expect((await post(a, { id: list.json().doors[0].id, code: B1 }, "/v1/doors/wrong")).json()).toEqual({ removed: true });
    expect((await a.inject({ url: "/v1/doors" })).json().doors).toEqual([]);
  });

  it("takes nothing without a code that's been given out", async () => {
    const a = app(gap);
    const none = "2222-2222-2222";
    expect((await post(a, { ...AT, number: "14", code: none })).statusCode).toBe(403);
    expect((await post(a, { ...AT, number: "14" })).statusCode).toBe(400);
    expect((await post(a, { id: "0".repeat(16), code: none }, "/v1/doors/wrong")).statusCode).toBe(403);
    expect((await post(a, { code: none }, "/v1/doors/code")).statusCode).toBe(403);
    const code = store.newCode();
    expect(code).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
    expect((await post(a, { code: ` ${code.toLowerCase().replaceAll("-", " ")} ` }, "/v1/doors/code")).json()).toEqual({ ok: true });
    expect(store.removeCode(code)).toBe(true);
    expect((await post(a, { code }, "/v1/doors/code")).statusCode).toBe(403);
  });

  it("doesn't count one officer's code twice, however it's typed", async () => {
    const a = app(gap);
    const at = { lat: AT.lat, lng: AT.lng + 0.01 };
    for (const code of [A1, A1.toLowerCase(), A1.replaceAll("-", "")])
      expect((await post(a, { ...at, number: "9", code })).json()).toEqual({ state: "pending" });
  });

  it("counts one IPv6 network as one address", () => {
    expect(network("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2");
    expect(network("2001:db8:1:2::9")).toBe("2001:db8:1:2");
    expect(network("2001:DB8::9")).toBe("2001:db8:0:0");
    expect(network("::1")).toBe("0:0:0:0");
    expect(network("::ffff:1.2.3.4")).toBe("1.2.3.4");
    expect(network("1.2.3.4")).toBe("1.2.3.4");
  });

  it("offers the streets there, and takes no other", async () => {
    const a = app(gap);
    expect((await post(a, AT, "/v1/doors/streets")).json()).toEqual({ streets: ["Devonia Road", "Grantbridge Street"] });
    expect((await post(a, { ...AT, number: "14", road: "Grantbridge Street", code: A1 })).json()).toEqual({ state: "pending" });
    expect((await post(a, { ...AT, number: "14", road: "Bob lives here", code: A1 })).statusCode).toBe(422);
    expect(streetsAt([{ names: ["A1", "Upper Street"] }], null)).toEqual(["Upper Street"]);
    const own = await post(app(async () => ({ number: "12", road: "Devonia Road" })), AT, "/v1/doors/streets");
    expect([own.statusCode, own.json().number]).toEqual([409, "12"]);
  });

  it("never replaces the map's own number, and adds nothing it can't check", async () => {
    const own = await post(app(async () => ({ number: "12", road: "Devonia Road" })), { ...AT, number: "14", code: A1 });
    expect([own.statusCode, own.json()]).toEqual([409, { error: "already-numbered", number: "12" }]);
    const down = app(async () => { throw new Error("down"); });
    expect((await post(down, { ...AT, number: "14", code: A1 })).statusCode).toBe(503);
  });

  it("refuses words, places outside the area, a flood, and everything when it isn't set up", async () => {
    const a = app(gap);
    expect((await post(a, { ...AT, number: "Bob", code: A1 })).statusCode).toBe(422);
    expect((await post(a, { lat: 53.3, lng: -6.2, number: "14", code: A1 })).statusCode).toBe(422);
    for (let i = 0; i < 20; i++) await post(a, { ...AT, number: "14", code: A1 });
    expect((await post(a, { ...AT, number: "14", code: A1 })).statusCode).toBe(429);
    expect((await post(app(), { ...AT, number: "14", code: A1 })).statusCode).toBe(503);
  });
});

describe("what the map has at a building", () => {
  const square = { type: "Polygon", coordinates: [[[-0.1009, 51.5352], [-0.1007, 51.5352], [-0.1007, 51.5354], [-0.1009, 51.5354], [-0.1009, 51.5352]]] };
  const at = (body: object, status = 200) =>
    new NominatimClient("http://n", {} as BoroughLookup, (async () => new Response(JSON.stringify(body), { status })) as typeof fetch)
      .doorAt(AT.lat, AT.lng);
  const address = { house_number: "12", road: "Devonia Road" };

  it("counts the building's own number, not a neighbour's or an estimated one", async () => {
    expect(await at({ osm_type: "way", lat: "51.5353", lon: "-0.1008", geojson: square, address })).toEqual({ number: "12", road: "Devonia Road" });
    expect((await at({ osm_type: "way", lat: "51.5360", lon: "-0.1008", geojson: { type: "Polygon", coordinates: [[[-0.1, 51.536], [-0.0999, 51.536], [-0.0999, 51.5361], [-0.1, 51.536]]] }, address })).number).toBeNull();
    expect((await at({ osm_type: "node", lat: "51.53531", lon: "-0.1008", geojson: { type: "Point" }, address })).number).toBe("12");
    expect((await at({ osm_type: "node", lat: "51.53540", lon: "-0.1008", geojson: { type: "Point" }, address })).number).toBeNull();
    expect((await at({ osm_type: "way", lat: "51.5353", lon: "-0.1008", geojson: { type: "Point" }, address })).number).toBeNull();
  });

  it("fails rather than guessing when the lookup fails", async () => {
    await expect(at({}, 500)).rejects.toThrow();
  });
});
