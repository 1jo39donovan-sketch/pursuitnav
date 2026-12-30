// Door numbers officers add where the map has none.
//
// A number shows to everyone only once two different people have each typed
// the same one for the same building; the second isn't shown the first's. A
// number the map already has is never replaced (app.ts asks our Nominatim
// first, and recheck() puts ours away if the map gets one later).
//
// Kept: where the building is, its number and its street. Until a number is
// confirmed, also the day it was added and a scrambled form of the adder's
// random key, salted afresh for each entry, so two entries by one person
// can't be linked; both are deleted on confirmation, and the whole entry
// after PENDING_DAYS if nobody confirms it. Never a callsign, team or time.
//
// Confirmed numbers are open data (ODbL): they fill gaps in OpenStreetMap, so
// its licence asks for them to be shared the same way. GET /v1/doors is that
// download.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { distanceM } from "./geo.js";

/** A door or a run of them: 14, 14A, 12-16. Numbers only, so it can't become a note about someone. */
export const DOOR_NUMBER = /^[1-9]\d{0,3}[A-Z]?(-[1-9]\d{0,3}[A-Z]?)?$/;
/** The same number this close is the same door. */
export const SAME_DOOR_M = 15;
/** A different number this close is the same building's. */
export const SAME_SPOT_M = 3;
export const PENDING_DAYS = 90;
/** Unconfirmed entries kept at most, so a flood can't fill the disk. */
export const MAX_PENDING = 20_000;
const DAY_MS = 86_400_000;

export interface Door {
  id: string;
  lat: number;
  lng: number;
  number: string;
  road: string;
}

/** "14 a" → "14A"; null if it isn't a door number. */
export function doorNumber(typed: string): string | null {
  const n = typed.toUpperCase().replace(/\s+/g, "").replace(/[–—]/g, "-");
  return DOOR_NUMBER.test(n) ? n : null;
}

/** The street names a building could be on: those of the roads near it, and the map's own guess. Not road numbers (A1). */
export function streetsAt(edges: { names: string[] }[], guess: string | null): string[] {
  const names = [...(guess ? [guess] : []), ...edges.flatMap((e) => e.names)];
  return [...new Set(names)].filter((n) => !/^[ABM]\d+(\(M\))?$/i.test(n)).slice(0, 8);
}

export type Added = { state: "pending" | "confirmed" } | { state: "taken"; number: string } | { state: "full" };

export class DoorStore {
  private readonly db: DatabaseSync;
  /** Changes whenever the confirmed list does, for its ETag. */
  private version = randomBytes(8).toString("hex");

  constructor(
    file = ":memory:",
    private readonly now: () => number = Date.now,
  ) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    // state: pending, confirmed, wrong (reported), mapped (the map has its own now).
    this.db.exec(`
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS doors (id TEXT PRIMARY KEY, lat REAL NOT NULL, lng REAL NOT NULL,
                                        number TEXT NOT NULL, road TEXT NOT NULL, state TEXT NOT NULL,
                                        salt TEXT, by TEXT, day INTEGER);
      CREATE INDEX IF NOT EXISTS doors_place ON doors (state, lat);
    `);
  }

  private near(state: string, lat: number, lng: number, metres: number) {
    const d = metres / 100_000; // A little over, in degrees of latitude; measured properly below.
    const rows = this.db
      .prepare("SELECT * FROM doors WHERE state = ? AND lat BETWEEN ? AND ?")
      .all(state, lat - d, lat + d) as unknown as (Door & { salt: string; by: string })[];
    return rows.filter((r) => distanceM([lng, lat], [r.lng, r.lat]) <= metres);
  }

  /** One person's number for a building the map has none for. `by` is their phone's random key. */
  add(lat: number, lng: number, number: string, road: string, by: string): Added {
    this.expire();
    const shown = this.near("confirmed", lat, lng, SAME_DOOR_M);
    if (shown.some((r) => r.number === number && r.road === road)) return { state: "confirmed" };
    const taken = shown.find((r) => distanceM([lng, lat], [r.lng, r.lat]) <= SAME_SPOT_M);
    if (taken) return { state: "taken", number: taken.number };

    const scramble = (salt: string) => createHash("sha256").update(salt).update(by).digest("hex");
    const same = this.near("pending", lat, lng, SAME_DOOR_M).filter((r) => r.number === number && r.road === road);
    if (same.some((r) => r.by === scramble(r.salt))) return { state: "pending" };
    const first = same[0];
    if (first) {
      this.db.prepare("UPDATE doors SET state = 'confirmed', salt = NULL, by = NULL, day = NULL WHERE id = ?").run(first.id);
      this.changed();
      return { state: "confirmed" };
    }
    const { n } = this.db.prepare("SELECT count(*) AS n FROM doors WHERE state = 'pending'").get() as { n: number };
    if (n >= MAX_PENDING) return { state: "full" };
    const salt = randomBytes(16).toString("hex");
    this.db
      .prepare("INSERT INTO doors (id, lat, lng, number, road, state, salt, by, day) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)")
      .run(randomBytes(8).toString("hex"), lat, lng, number, road, salt, scramble(salt), Math.floor(this.now() / DAY_MS));
    return { state: "pending" };
  }

  /** Someone says a shown number is wrong: off every map at once, until two people add one again. */
  wrong(id: string): boolean {
    return this.hide(id, "wrong");
  }

  private hide(id: string, state: "wrong" | "mapped"): boolean {
    const done = this.db.prepare("UPDATE doors SET state = ? WHERE id = ? AND state = 'confirmed'").run(state, id);
    if (!done.changes) return false;
    this.changed();
    return true;
  }

  confirmed(): Door[] {
    return this.db
      .prepare("SELECT id, lat, lng, number, road FROM doors WHERE state = 'confirmed' ORDER BY id")
      .all() as unknown as Door[];
  }

  /** Puts back numbers from a saved copy of GET /v1/doors. Ones here already, whatever became of them, are left as they are. */
  restore(copy: unknown): number {
    const doors = (copy as { doors?: unknown } | null)?.doors;
    if (!Array.isArray(doors)) throw new Error("not a copy of /v1/doors");
    const good = doors.filter(
      (d): d is Door =>
        /^[0-9a-f]{16}$/.test(d?.id) &&
        Number.isFinite(d.lat) &&
        Number.isFinite(d.lng) &&
        doorNumber(String(d.number)) === d.number &&
        typeof d.road === "string" &&
        d.road.length > 0 &&
        d.road.length <= 120,
    );
    if (good.length !== doors.length) throw new Error(`${doors.length - good.length} of ${doors.length} entries are damaged`);
    const put = this.db.prepare("INSERT OR IGNORE INTO doors (id, lat, lng, number, road, state) VALUES (?, ?, ?, ?, ?, 'confirmed')");
    let n = 0;
    this.db.exec("BEGIN");
    try {
      for (const d of good) n += Number(put.run(d.id, d.lat, d.lng, d.number, d.road).changes);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    this.changed();
    return n;
  }

  get etag(): string {
    return `"${this.version}"`;
  }

  private changed() {
    this.version = randomBytes(8).toString("hex");
  }

  /** Deletes numbers nobody confirmed in time. */
  expire() {
    this.db
      .prepare("DELETE FROM doors WHERE state = 'pending' AND day < ?")
      .run(Math.floor(this.now() / DAY_MS) - PENDING_DAYS);
  }

  /** Puts ours away wherever the map now has a number of its own. */
  async recheck(mapped: (lat: number, lng: number) => Promise<string | null>) {
    this.expire();
    for (const d of this.confirmed()) if (await mapped(d.lat, d.lng)) this.hide(d.id, "mapped");
  }
}
