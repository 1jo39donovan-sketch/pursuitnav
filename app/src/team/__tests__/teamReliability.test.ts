import { describe, expect, it } from "vitest";

import { TeamError } from "../../api/teams";
import { oneAtATime } from "../oneAtATime";
import { ageText, OLD_POSITION_MS } from "../people";
import { failedText } from "../sendOnce";

describe("finding 13: one team check at a time", () => {
  it("never overlaps, and asks made meanwhile share one more run after it", async () => {
    let active = 0;
    let most = 0;
    let runs = 0;
    const gates: (() => void)[] = [];
    const check = oneAtATime(async () => {
      runs++;
      active++;
      most = Math.max(most, active);
      await new Promise<void>((r) => gates.push(r));
      active--;
    });
    const a = check();
    const b = check();
    const c = check();
    expect(b).toBe(c);
    expect(runs).toBe(1);
    gates.shift()!();
    await a;
    await Promise.resolve();
    expect(runs).toBe(2);
    gates.shift()!();
    await b;
    expect(most).toBe(1);
    expect(runs).toBe(2);
  });

  it("a failed run doesn't stop the next", async () => {
    let n = 0;
    const check = oneAtATime(async () => {
      n++;
      if (n === 1) throw new Error("offline");
    });
    const first = check().catch(() => "failed");
    const second = check();
    expect(await first).toBe("failed");
    await second;
    expect(n).toBe(2);
  });
});

describe("finding 14: a failed stand-down, respond or join is said", () => {
  it("unconfirmed: still being tried", () => {
    expect(failedText("Stand-down", new TeamError("Not sent yet (503). Trying again.", true), "x")).toBe(
      "Stand-down: couldn't confirm yet, checking again.",
    );
  });

  it("refused: says why and where to try again", () => {
    expect(
      failedText("Stand-down", new TeamError("Not sent (400)."), "Stand down again from the Team list, or use your radio."),
    ).toBe("Stand-down not sent. Not sent (400). Stand down again from the Team list, or use your radio.");
  });
});

describe("finding 31: a colleague's old position says how old on the map", () => {
  it("nothing under 2 minutes, then whole minutes", () => {
    expect(ageText(OLD_POSITION_MS - 1)).toBe("");
    expect(ageText(OLD_POSITION_MS)).toBe("· 2 min ago");
    expect(ageText(9.5 * 60_000)).toBe("· 9 min ago");
  });
});
