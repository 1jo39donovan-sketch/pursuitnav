import { describe, expect, it, vi } from "vitest";

import { keepLinked, LINK_RETRY_MS } from "../instantLink";

/** A fake server: answers from a script, one per wait, then the phone stops. */
function run(answers: (number | null | "ended")[], opts: { quick?: boolean } = {}) {
  let t = 0;
  const asked: number[] = [];
  const pauses: number[] = [];
  const changed = vi.fn();
  let i = 0;
  const done = keepLinked({
    wait: async (since) => {
      asked.push(since);
      const a = answers[i++];
      if (a === "ended") throw new Error("ended");
      t += opts.quick ? 10 : 25_000;
      return a ?? null;
    },
    changed,
    stopped: () => i >= answers.length,
    pause: async (ms) => {
      pauses.push(ms);
      t += ms;
    },
    now: () => t,
  });
  return { done, asked, pauses, changed };
}

describe("the team's instant link (EMER within a second, 5 Dec)", () => {
  it("loads the team as soon as the server says something was posted", async () => {
    const r = run([0, 0, 1, 2, 2]);
    await r.done;
    // First: where the team is now; then wait on each version in turn.
    expect(r.asked).toEqual([-1, 0, 0, 1, 2]);
    expect(r.changed).toHaveBeenCalledTimes(2);
  });

  it("doesn't count the first answer as news", async () => {
    const r = run([3, 3]);
    await r.done;
    expect(r.changed).not.toHaveBeenCalled();
  });

  it("loads the team after a server restart (version back to 0)", async () => {
    const r = run([5, 0, 0]);
    await r.done;
    expect(r.changed).toHaveBeenCalledTimes(1);
    expect(r.asked).toEqual([-1, 5, 0]);
  });

  it("an older server or no signal: waits 15 s before asking again, and the 15-second check carries on", async () => {
    const r = run([null, null, 0]);
    await r.done;
    expect(r.pauses).toEqual([LINK_RETRY_MS, LINK_RETRY_MS]);
  });

  it("a busy server answering at once with nothing new: backs off rather than hammering it", async () => {
    const r = run([0, 0, 0, 0], { quick: true });
    await r.done;
    expect(r.pauses).toEqual([LINK_RETRY_MS, LINK_RETRY_MS]);
  });

  it("finding 12: no such team yet (or forgotten) waits and asks again, then loads the team", async () => {
    const r = run([0, "ended", 3, 3]);
    await r.done;
    expect(r.asked).toEqual([-1, 0, -1, 3]);
    expect(r.pauses).toEqual([LINK_RETRY_MS]);
    expect(r.changed).toHaveBeenCalledTimes(1);
  });
});
