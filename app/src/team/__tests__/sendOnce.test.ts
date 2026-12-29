import { describe, expect, it, vi } from "vitest";

import { TeamError } from "../../api/teams";
import { newRequestId, sendOnce } from "../sendOnce";

vi.mock("../../config", () => ({ API_URL: "https://example.test" }));

/** A server that stores each request ID once, like the real one; `drop` loses the answer (not the request). */
function fakeServer() {
  const stored = new Map<string, number>();
  return {
    stored,
    post: (rid: string, opts: { arrives: boolean; answered: boolean }) => async () => {
      if (opts.arrives) stored.set(rid, (stored.get(rid) ?? 0) + 1 > 0 ? 1 : 0);
      if (!opts.answered) throw new TeamError("No answer from the BlueRoute server: not confirmed yet.", true);
    },
    has: (rid: string) => async () => stored.has(rid),
  };
}

describe("sending a team action once (H1)", () => {
  it("a timeout then a retry gives exactly one EMER", async () => {
    const server = fakeServer();
    const rid = newRequestId();
    let calls = 0;
    // First post times out without arriving; the retry (same ID) arrives.
    const post = async () => {
      calls++;
      await server.post(rid, { arrives: calls > 1, answered: calls > 1 })();
    };
    expect(await sendOnce(post, server.has(rid))).toBe("sent");
    expect(server.stored.size).toBe(1);
    expect(calls).toBe(2);
  });

  it("a timeout where the server did act shows success, without posting again", async () => {
    const server = fakeServer();
    const rid = newRequestId();
    const post = vi.fn(server.post(rid, { arrives: true, answered: false }));
    expect(await sendOnce(post, server.has(rid))).toBe("sent");
    expect(post).toHaveBeenCalledTimes(1);
    expect(server.stored.size).toBe(1);
  });

  it("a real failure is a clear failure, and no EMER is made", async () => {
    const server = fakeServer();
    const rid = newRequestId();
    const refused = async () => {
      throw new TeamError("Not sent: this phone isn't in the team yet. Try again in a moment.");
    };
    await expect(sendOnce(refused, server.has(rid))).rejects.toThrow("isn't in the team");
    expect(server.stored.size).toBe(0);
  });

  it("no answer and no way to check: unconfirmed, never a routing message", async () => {
    const rid = newRequestId();
    const server = fakeServer();
    const post = server.post(rid, { arrives: false, answered: false });
    const check = async () => {
      throw new TeamError("No signal: not confirmed yet.", true);
    };
    expect(await sendOnce(post, check)).toBe("unconfirmed");
  });

  it("makes a new ID per action", () => {
    expect(newRequestId()).not.toBe(newRequestId());
    expect(newRequestId()).toMatch(/^[A-Za-z0-9-]{8,40}$/);
  });
});
