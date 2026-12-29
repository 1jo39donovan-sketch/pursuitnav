// The pursuit being recorded now, saved to the phone as it goes: every 10 s,
// on a new road, and at End pursuit, so a crash or a closed app loses at most
// a few seconds. Records over 7 days old are deleted when the app opens and
// whenever the list is read.
import { addPoint, endRecord, expired, newRecord, type PursuitPoint, type PursuitRecord } from "./record";

/** At least this often while recording. */
export const SAVE_EVERY_MS = 10_000;

export interface PursuitStore {
  savePursuit(record: PursuitRecord): void;
  listPursuits(): PursuitRecord[];
  deletePursuit(id: string): void;
}

export class PursuitRecorder {
  private current: PursuitRecord | null = null;
  private savedAt = 0;
  private listeners = new Set<() => void>();

  constructor(
    private readonly store: PursuitStore,
    private readonly now: () => number = Date.now,
  ) {}

  get recording(): PursuitRecord | null {
    return this.current;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() {
    for (const fn of this.listeners) fn();
  }

  private save(record: PursuitRecord) {
    try {
      this.store.savePursuit(record);
      this.savedAt = this.now();
    } catch {
      // Storage full or blocked: kept in memory, tried again at the next save.
    }
  }

  /** Starts a record (ending any left open, e.g. the app closed mid-pursuit). */
  start(callsign: string): PursuitRecord {
    if (this.current) this.end();
    this.tidy();
    const at = this.now();
    const id = `p${at.toString(36)}${Math.floor(Math.random() * 36 ** 4).toString(36)}`;
    this.current = newRecord(id, at, callsign);
    this.save(this.current);
    this.changed();
    return this.current;
  }

  /** A moment as the screen shows it; kept if it's time for a point. */
  add(p: PursuitPoint): void {
    if (!this.current) return;
    const next = addPoint(this.current, p);
    if (next === this.current) return;
    const newRoad = next.points.at(-1)?.road !== this.current.points.at(-1)?.road;
    this.current = next;
    if (newRoad || this.now() - this.savedAt >= SAVE_EVERY_MS) this.save(next);
  }

  end(): PursuitRecord | null {
    if (!this.current) return null;
    const done = endRecord(this.current, this.now());
    this.current = null;
    this.save(done);
    this.changed();
    return done;
  }

  /** Deletes records over 7 days old, and closes any left open by a closed app (at its last point). */
  tidy(): void {
    const now = this.now();
    try {
      for (const r of this.store.listPursuits()) {
        if (expired(r, now)) this.store.deletePursuit(r.id);
        else if (r.endedAt === null && r.id !== this.current?.id) {
          this.store.savePursuit(endRecord(r, r.points.at(-1)?.t ?? r.startedAt));
        }
      }
    } catch {
      // Storage blocked: tried again next time.
    }
  }

  /** Every record still kept, newest first (tidied first). */
  list(): PursuitRecord[] {
    this.tidy();
    try {
      return this.store.listPursuits();
    } catch {
      return [];
    }
  }

  remove(id: string): void {
    this.store.deletePursuit(id);
    this.changed();
  }
}
