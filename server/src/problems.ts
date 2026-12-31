// "Report a problem": what a crew typed, its kind, and the app version, phone
// type and last error code. Kept here, on our own server, and read on the
// private /problems page (problemRoutes.ts), then deleted after 90 days or
// sooner by hand.
//
// Nothing says who sent one: no install ID, callsign, position or IP address,
// and only the day it came, not the time.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { KEEP_DAYS } from "./pages.js";

export const PROBLEM_KINDS = {
  route: "Route or directions",
  address: "Address or map",
  team: "Team, messages or EMER",
  app: "App slow, stuck or crashed",
  other: "Something else",
} as const;
export type ProblemKind = keyof typeof PROBLEM_KINDS;

export const MAX_TEXT = 500;
/** Most kept at once, so nobody can fill the disk. */
export const MAX_PROBLEMS = 1_000;
const DAY_MS = 86_400_000;

export interface NewProblem {
  kind: ProblemKind;
  text: string;
  version: string;
  platform: string;
  /** The last error screen's code ("BR-3F9A"), if there was one. */
  error?: string;
}

export interface Problem extends NewProblem {
  id: number;
  /** yyyy-mm-dd, UTC. */
  day: string;
}

export class ProblemStore {
  private readonly db: DatabaseSync;

  constructor(
    file = ":memory:",
    private readonly now = () => Date.now(),
    private readonly most = MAX_PROBLEMS,
  ) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    // secure_delete: a deleted report's text is overwritten in the file, not just unlisted.
    this.db.exec(`
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS problems (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, kind TEXT NOT NULL,
                                           text TEXT NOT NULL, version TEXT NOT NULL, platform TEXT NOT NULL, error TEXT);
    `);
  }

  private today(): string {
    return new Date(this.now()).toISOString().slice(0, 10);
  }

  /** False when there's no room for another. */
  add(p: NewProblem): boolean {
    this.sweep();
    if (this.size() >= this.most) return false;
    this.db
      .prepare("INSERT INTO problems (day, kind, text, version, platform, error) VALUES (?, ?, ?, ?, ?, ?)")
      .run(this.today(), p.kind, p.text, p.version, p.platform, p.error ?? null);
    return true;
  }

  /** Newest first. */
  list(): Problem[] {
    this.sweep();
    return this.db.prepare("SELECT * FROM problems ORDER BY id DESC").all() as unknown as Problem[];
  }

  size(): number {
    return (this.db.prepare("SELECT count(*) AS n FROM problems").get() as { n: number }).n;
  }

  remove(id: number) {
    this.db.prepare("DELETE FROM problems WHERE id = ?").run(id);
  }

  /** Deletes reports past their 90 days. Run hourly, and before reading. */
  sweep() {
    const oldest = new Date(this.now() - KEEP_DAYS * DAY_MS).toISOString().slice(0, 10);
    this.db.prepare("DELETE FROM problems WHERE day <= ?").run(oldest);
  }

  close() {
    this.db.close();
  }
}
