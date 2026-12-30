// Door numbers a permanent team adds where the map has none (standing.ts
// decides who may read or change them).
//
// Each is sealed on the officer's phone with a key only the team has, so the
// server can't read the number, the street or the place, and doesn't know who
// added it or when. Kept until a member takes it off or the team ends.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Kept per team, and in all, so nobody can fill the disk. */
export const MAX_TEAM_DOORS = 2_000;
export const MAX_DOORS = 500_000;
/** Every team can still add this many when others have used up the rest. */
export const ALWAYS_ROOM = 25;
/** Largest sealed number. */
export const MAX_DOOR_CHARS = 600;

export interface SealedDoor {
  id: string;
  blob: string;
}

/** The street names a building could be on: those of the roads near it, and the map's own guess. Not road numbers (A1). */
export function streetsAt(edges: { names: string[] }[], guess: string | null): string[] {
  const names = [...(guess ? [guess] : []), ...edges.flatMap((e) => e.names)];
  return [...new Set(names)].filter((n) => !/^[ABM]\d+(\(M\))?$/i.test(n)).slice(0, 8);
}

export class DoorStore {
  private readonly db: DatabaseSync;

  constructor(
    file = ":memory:",
    private readonly most = MAX_DOORS,
  ) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS team_doors (team TEXT NOT NULL, id TEXT NOT NULL, blob TEXT NOT NULL,
                                             PRIMARY KEY (team, id)) WITHOUT ROWID;
    `);
  }

  list(team: string): SealedDoor[] {
    return this.db.prepare("SELECT id, blob FROM team_doors WHERE team = ?").all(team) as unknown as SealedDoor[];
  }

  /** False when there's no room. The same one twice (no answer the first time) is added once. */
  add(team: string, { id, blob }: SealedDoor): boolean {
    const count = (where: string, ...args: string[]) =>
      (this.db.prepare(`SELECT count(*) AS n FROM team_doors ${where}`).get(...args) as { n: number }).n;
    const theirs = count("WHERE team = ?", team);
    if (theirs >= MAX_TEAM_DOORS || (theirs >= ALWAYS_ROOM && count("") >= this.most)) return false;
    this.db.prepare("INSERT OR IGNORE INTO team_doors (team, id, blob) VALUES (?, ?, ?)").run(team, id, blob);
    return true;
  }

  remove(team: string, id: string): boolean {
    return this.db.prepare("DELETE FROM team_doors WHERE team = ? AND id = ?").run(team, id).changes > 0;
  }

  clear(team: string) {
    this.db.prepare("DELETE FROM team_doors WHERE team = ?").run(team);
  }
}
