import { describe, expect, it } from "vitest";

import { buildApp } from "../../src/app.js";
import { BoroughLookup } from "../../src/boroughArea.js";
import type { ServerConfig } from "../../src/config.js";
import { ALWAYS_ROOM, DoorStore, MAX_TEAM_DOORS, streetsAt } from "../../src/doors.js";
import { NominatimClient, type DoorAt } from "../../src/nominatim.js";
import type { Matcher, Router } from "../../src/valhalla.js";

const AT = { lat: 51.5353, lng: -0.1008 };

describe("a team's door numbers", () => {
  it("are kept per team, once each, up to a limit", () => {
    const s = new DoorStore();
    expect(s.add("a", { id: "1", blob: "x" })).toBe(true);
    expect(s.add("a", { id: "1", blob: "y" })).toBe(true);
    s.add("b", { id: "1", blob: "z" });
    expect(s.list("a")).toEqual([{ id: "1", blob: "x" }]);
    s.clear("a");
    expect([s.list("a"), s.list("b").length]).toEqual([[], 1]);
    for (let i = 0; i < MAX_TEAM_DOORS; i++) s.add("a", { id: `${i}`, blob: "x" });
    expect(s.add("a", { id: "more", blob: "x" })).toBe(false);
    expect(s.remove("a", "5")).toBe(true);
    expect(s.add("a", { id: "more", blob: "x" })).toBe(true);
  });

  it("leave room for every team when others have used up the rest", () => {
    const s = new DoorStore(undefined, 40);
    const add = (team: string, n: number) => Array.from({ length: n }, (_, i) => s.add(team, { id: `${i}`, blob: "x" })).filter(Boolean).length;
    expect(add("hoarder", 100)).toBe(40);
    expect(add("late", 100)).toBe(ALWAYS_ROOM);
  });
});

const config = { bounds: [-0.8, 50.8, 1.6, 52.2] } as unknown as ServerConfig;
const matcher = { locate: async () => [{ names: ["Grantbridge Street"] }, { names: ["A1"] }] } as unknown as Matcher;
const ask = (doorAt?: DoorAt, at = AT) =>
  buildApp(config, {} as Router, undefined, matcher, undefined, undefined, undefined, undefined, undefined, undefined, undefined, doorAt)
    .inject({ method: "POST", url: "/v1/doors/streets", payload: at });

describe("before a number is added", () => {
  it("gives the streets by a building with none", async () => {
    expect((await ask(async () => ({ number: null, road: "Devonia Road" }))).json()).toEqual({ streets: ["Devonia Road", "Grantbridge Street"] });
    expect(streetsAt([{ names: ["A1", "Upper Street"] }], null)).toEqual(["Upper Street"]);
  });

  it("says so when the map has its own, and never when it can't tell", async () => {
    const own = await ask(async () => ({ number: "12", road: "Devonia Road" }));
    expect([own.statusCode, own.json()]).toEqual([409, { error: "already-numbered", number: "12" }]);
    expect((await ask(async () => { throw new Error("down"); })).statusCode).toBe(503);
    expect((await ask()).statusCode).toBe(503);
    expect((await ask(async () => ({ number: null, road: null }), { lat: 53.3, lng: -6.2 })).statusCode).toBe(422);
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
