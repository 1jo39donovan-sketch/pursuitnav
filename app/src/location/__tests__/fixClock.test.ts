import { describe, expect, it } from "vitest";

import { everyWithFixes, later, pauseWithFixes, positionArrived, type Clock } from "../fixClock";

/** A clock whose timers never fire unless told: like Android with the screen locked. */
function lockedPhone() {
  let t = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let id = 0;
  const fixFns = new Set<() => void>();
  const clock: Clock = {
    now: () => t,
    setTimeout: (fn, ms) => {
      timers.set(++id, { at: t + ms, fn });
      return id;
    },
    clearTimeout: (x) => void timers.delete(x as number),
  };
  return {
    clock,
    onFix: (fn: () => void) => {
      fixFns.add(fn);
      return () => void fixFns.delete(fn);
    },
    advance(ms: number) {
      t += ms;
    },
    fix() {
      for (const fn of [...fixFns]) fn();
    },
    /** Screen on: due timers fire. */
    fireTimers() {
      for (const [k, v] of [...timers])
        if (v.at <= t) {
          timers.delete(k);
          v.fn();
        }
    },
    listeners: () => fixFns.size,
  };
}

describe("waits that carry on with the screen locked", () => {
  it("a pause ends at the first position after its time", async () => {
    const p = lockedPhone();
    let done = false;
    void pauseWithFixes(15_000, p.onFix, p.clock).then(() => (done = true));
    p.advance(10_000);
    p.fix();
    await Promise.resolve();
    expect(done).toBe(false);
    p.advance(5_000);
    p.fix();
    await Promise.resolve();
    expect(done).toBe(true);
    expect(p.listeners()).toBe(0);
  });

  it("a pause still ends on its timer with the screen on", async () => {
    const p = lockedPhone();
    let done = false;
    void pauseWithFixes(1_000, p.onFix, p.clock).then(() => (done = true));
    p.advance(1_000);
    p.fireTimers();
    await Promise.resolve();
    expect(done).toBe(true);
  });

  it("the team check runs every 15 s on positions alone", () => {
    const p = lockedPhone();
    let runs = 0;
    const stop = everyWithFixes(15_000, () => runs++, p.onFix, p.clock);
    for (let i = 0; i < 12; i++) {
      p.advance(5_000);
      p.fix();
    }
    expect(runs).toBe(4);
    stop();
    p.advance(15_000);
    p.fix();
    expect(runs).toBe(4);
  });

  it("doesn't run twice when the timer and a position come together", () => {
    const p = lockedPhone();
    let runs = 0;
    everyWithFixes(15_000, () => runs++, p.onFix, p.clock);
    p.advance(15_000);
    p.fireTimers();
    p.fix();
    expect(runs).toBe(1);
  });
});

describe("single waits", () => {
  it("one that fails doesn't hold up the others that are due", () => {
    const ran: string[] = [];
    later(() => {
      ran.push("first");
      throw new Error("bad");
    }, 0);
    later(() => ran.push("second"), 0);
    expect(() => positionArrived()).toThrow("bad");
    expect(ran).toEqual(["first", "second"]);
  });
});
