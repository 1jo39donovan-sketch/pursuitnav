import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { keepLinked } from "../instantLink";
import { ASK_AGAIN_MS, ASK_TIMES, firstAnswer, linkWaits, onOpened } from "../opening";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const never = () => new Promise<string>(() => {});

describe("opening BlueRoute after the phone was locked (30 s for an EMER, 29 Dec)", () => {
  it("asks again after 2 s when the first request went on a dead connection", async () => {
    const signals: AbortSignal[] = [];
    const ask = vi.fn((s: AbortSignal) => (signals.push(s), signals.length === 1 ? never() : Promise.resolve("team")));
    const got = firstAnswer(ask, () => false);
    await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS);
    expect(await got).toBe("team");
    // The dead one is given up, and nothing more is asked.
    expect(signals[0]!.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("takes a slow first answer that comes after it asked again", async () => {
    let answer = (_: string) => {};
    const ask = vi.fn(() => (ask.mock.calls.length === 1 ? new Promise<string>((r) => (answer = r)) : never()));
    const got = firstAnswer(ask, () => false);
    await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS + 500);
    answer("slow");
    expect(await got).toBe("slow");
  });

  it("no signal for a moment: tries again after half a second, and gives up in the end", async () => {
    const ask = vi.fn(() => Promise.reject(new Error("no signal")));
    const got = firstAnswer(ask, () => false).catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(500 * ASK_TIMES);
    expect(await got).toBe("no signal");
    expect(ask).toHaveBeenCalledTimes(ASK_TIMES);
  });

  it("a team that has ended is said at once", async () => {
    const ask = vi.fn(() => Promise.reject(new Error("ended")));
    await expect(firstAnswer(ask, () => true)).rejects.toThrow("ended");
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("stops when told to", async () => {
    const stop = new AbortController();
    const got = firstAnswer(never, () => false, stop.signal);
    stop.abort();
    await expect(got).rejects.toThrow("Aborted");
  });

  it("counts only coming back from the background", () => {
    const opened = vi.fn();
    const change = onOpened(opened);
    for (const s of ["inactive", "active"]) change(s);
    expect(opened).not.toHaveBeenCalled();
    for (const s of ["inactive", "background", "inactive", "active", "active"]) change(s);
    expect(opened).toHaveBeenCalledTimes(1);
  });
});

describe("the instant link when the app is opened", () => {
  const link = (wait: (n: number, signal: AbortSignal) => Promise<number | null>) => {
    const waits = linkWaits((ms) => new Promise((r) => setTimeout(r, ms)));
    const changed = vi.fn();
    let n = 0;
    let stopped = false;
    void keepLinked({
      wait: () => wait(++n, waits.signal()),
      changed,
      stopped: () => stopped,
      pause: waits.pause,
      now: () => Date.now(),
    });
    return { waits, changed, asked: () => n, stop: () => ((stopped = true), waits.stop()) };
  };
  const held = (signal: AbortSignal) =>
    new Promise<null>((r) => signal.addEventListener("abort", () => r(null)));

  it("drops a dead held request and asks again at once, so a new EMER is loaded", async () => {
    const l = link((n, signal) => (n === 1 ? Promise.resolve(4) : n === 3 ? Promise.resolve(5) : held(signal)));
    await vi.advanceTimersByTimeAsync(0);
    expect(l.asked()).toBe(2);
    l.waits.opened();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.changed).toHaveBeenCalledTimes(1);
    expect(l.asked()).toBe(4);
    l.stop();
  });

  it("cuts a 15-second pause short", async () => {
    const l = link((n, signal) => (n === 1 ? Promise.resolve(null) : held(signal)));
    await vi.advanceTimersByTimeAsync(0);
    expect(l.asked()).toBe(1);
    l.waits.opened();
    await vi.advanceTimersByTimeAsync(0);
    expect(l.asked()).toBe(2);
    l.stop();
  });
});
