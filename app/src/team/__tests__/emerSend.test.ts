import { describe, expect, it } from "vitest";

import { TeamError } from "../../api/teams";
import { emerSendText, ownEmerPill, reportSend, type EmerSend } from "../emerSend";
import { UnconfirmedError } from "../sendOnce";

const run = async (send: () => Promise<void>, noPosition = false) => {
  const seen: EmerSend[] = [];
  const threw = await reportSend(send, (s) => seen.push(s), noPosition).then(
    () => false,
    () => true,
  );
  return { seen, threw };
};

describe("how a raised EMER is going", () => {
  it("says sent only once the server has answered", async () => {
    let answer = () => {};
    const seen: EmerSend[] = [];
    const done = reportSend(() => new Promise<void>((r) => (answer = r)), (s) => seen.push(s));
    expect(seen.map((s) => s.state)).toEqual(["sending"]);
    answer();
    await done;
    expect(seen.map((s) => s.state)).toEqual(["sending", "sent"]);
  });

  it("a refusal is not sent, and says why", async () => {
    const { seen, threw } = await run(() => Promise.reject(new TeamError("Not sent (400).")));
    expect(threw).toBe(true);
    expect(seen.at(-1)).toEqual({ state: "failed", why: "Not sent (400)." });
  });

  it("no answer: not confirmed, then how it ended", async () => {
    for (const arrived of [true, false]) {
      let end = (_: boolean) => {};
      const outcome = new Promise<boolean>((r) => (end = r));
      const { seen } = await run(() => Promise.reject(new UnconfirmedError(outcome)));
      expect(seen.at(-1)!.state).toBe("trying");
      end(arrived);
      await outcome;
      await Promise.resolve();
      expect(seen.at(-1)!.state).toBe(arrived ? "sent" : "failed");
    }
  });

  it("only the sent headline says SENT by itself", () => {
    const title = (state: EmerSend["state"]) => emerSendText({ state }, 2).title;
    expect(title("sent")).toBe("EMER – SENT");
    expect(title("failed")).toBe("EMER – NOT SENT");
    expect(emerSendText({ state: "failed", unsure: true }, 2).title).toBe("EMER – NOT CONFIRMED");
    expect(title("sending")).toBe("EMER – SENDING…");
    expect(title("trying")).toBe("EMER – NOT CONFIRMED");
  });

  it("says who it went to, and when nobody's there", () => {
    expect(emerSendText({ state: "sent" }, 1).detail).toBe("To your team: 1 other.");
    expect(emerSendText({ state: "sent" }, 0).detail).toContain("nobody else");
    expect(emerSendText({ state: "sent", noPosition: true }, 3).detail).toContain("Your position follows");
  });

  it("the pill says whether anyone has answered", () => {
    expect(ownEmerPill({ responders: [], seenBy: [] })).toBe("EMER SENT · no reply yet");
    expect(ownEmerPill({ responders: [], seenBy: ["NI-2"] })).toBe("EMER SENT · seen");
    expect(ownEmerPill({ responders: ["NI-2"], seenBy: ["NI-3"] })).toBe("EMER SENT · 1 responding");
  });
});
