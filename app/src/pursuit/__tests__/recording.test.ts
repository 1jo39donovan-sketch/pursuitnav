import { describe, expect, it } from "vitest";

import { KEEP_MS, type PursuitPoint, type PursuitRecord } from "../record";
import { PursuitRecorder, SAVE_EVERY_MS } from "../recording";

function memoryStore() {
  const rows = new Map<string, PursuitRecord>();
  let saves = 0;
  return {
    rows,
    saves: () => saves,
    savePursuit: (r: PursuitRecord) => {
      saves++;
      rows.set(r.id, r);
    },
    listPursuits: () => [...rows.values()].sort((a, b) => b.startedAt - a.startedAt),
    deletePursuit: (id: string) => void rows.delete(id),
  };
}

const p = (t: number, road = "Clapham Road"): PursuitPoint => ({
  t,
  lat: 51.47,
  lng: -0.12,
  acc: 5,
  mph: 30,
  limit: 30,
  road,
  heading: "N",
  borough: "Lambeth",
  junction: null,
});

describe("recording a pursuit", () => {
  it("saves at the start, on a new road, every 10 s, and at the end", () => {
    let now = 1_000_000;
    const s = memoryStore();
    const r = new PursuitRecorder(s, () => now);
    const at = (secs: number, road?: string) => {
      now = 1_000_000 + secs * 1000;
      r.add(p(now, road));
    };
    r.start("TEST-1");
    expect(s.saves()).toBe(1);
    at(2); // the first road: saved
    expect(s.saves()).toBe(2);
    at(4);
    at(6);
    at(10);
    expect(s.saves()).toBe(2);
    at(12); // 10 s since the last save
    expect(s.saves()).toBe(3);
    at(14, "Kennington Park Road"); // a new road
    expect(s.saves()).toBe(4);
    const done = r.end()!;
    expect(s.saves()).toBe(5);
    expect(done.endedAt).toBe(now);
    expect(s.rows.get(done.id)!.points).toHaveLength(6);
    expect(r.recording).toBeNull();
    expect(SAVE_EVERY_MS).toBe(10_000);
  });

  it("closes a record left open by a closed app, at its last point", () => {
    let now = 1_000_000;
    const s = memoryStore();
    const r = new PursuitRecorder(s, () => now);
    const rec = r.start("");
    now += 4000;
    r.add(p(now));
    // The app closes here; next time, it tidies.
    const again = new PursuitRecorder(s, () => now + 60_000);
    again.tidy();
    expect(s.rows.get(rec.id)!.endedAt).toBe(now);
  });

  it("deletes records 7 days after they started", () => {
    let now = 1_000_000;
    const s = memoryStore();
    const r = new PursuitRecorder(s, () => now);
    const old = r.start("");
    r.end();
    now += KEEP_MS;
    expect(r.list().map((x) => x.id)).not.toContain(old.id);
  });

  it("keeps recording in memory if the phone's storage fails", () => {
    const r = new PursuitRecorder(
      {
        savePursuit: () => {
          throw new Error("full");
        },
        listPursuits: () => [],
        deletePursuit: () => {},
      },
      () => 1_000_000,
    );
    r.start("");
    r.add(p(1_000_000));
    expect(r.recording!.points).toHaveLength(1);
  });
});
