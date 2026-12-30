// An EMER or area search never waits for its address (PM, review of #221,
// 29 Dec 2026). Nothing here moves a clock or sends a position: that is a
// locked phone in a tunnel, where neither a timer nor a position ends a wait.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { randomBytes } from "node:crypto";

import { TeamError } from "../../api/teams";
import { newCodeFor, openMessage } from "../codeChange";
import { newTeamCode, normaliseCode, seal, teamKeys } from "../crypto";
import { deliverOnce, PENDING_MS, sendThenAddress, settlePending, UnconfirmedError, type PendingAction } from "../sendOnce";
import { addressKeepMs, SIGNAL_KEEP_MS, liveEmers, liveSearches, toSignal, withAddresses, type Signal, type SignalBody } from "../signals";

vi.mock("../../config", () => ({ API_URL: "https://example.test" }));

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const words = { ok: "EMER sent", failed: "EMER not confirmed: send it again" };
const never = () => new Promise<never>(() => {});

describe("on a locked phone with no positions coming", () => {
  beforeEach(() => vi.stubGlobal("setTimeout", () => 0));
  afterEach(() => vi.unstubAllGlobals());

  it("sends the EMER at once when the address lookup never answers", async () => {
    const send = vi.fn(() => Promise.resolve());
    const address = vi.fn(() => Promise.resolve());
    const sent = sendThenAddress(send, never, address);
    expect(send).toHaveBeenCalledTimes(1);
    await expect(sent).resolves.toBeUndefined();
    await settle();
    expect(address).not.toHaveBeenCalled();
  });

  it("has the EMER on the retry list from the start, even if its first request hangs", async () => {
    const pending = new Map<string, PendingAction>();
    const post = vi.fn(never);
    void deliverOnce(pending, "r1", words, post, never, true);
    expect(post).toHaveBeenCalledTimes(1);
    // What each team check does with the list.
    void pending.get("r1")!.post();
    expect(post).toHaveBeenCalledTimes(2);
  });
});

describe("the retry list", () => {
  const unsure = () => Promise.reject(new TeamError("No answer", true));

  it("is cleared once sent, or refused", async () => {
    const pending = new Map<string, PendingAction>();
    await deliverOnce(pending, "r1", words, () => Promise.resolve(), async () => true, true);
    expect(pending.size).toBe(0);
    const refused = () => Promise.reject(new TeamError("Not sent (400)."));
    await expect(deliverOnce(pending, "r2", words, refused, async () => false, true)).rejects.toThrow("Not sent (400).");
    expect(pending.size).toBe(0);
  });

  it("keeps an unconfirmed action, urgent or not, and says so", async () => {
    for (const urgent of [true, false]) {
      const pending = new Map<string, PendingAction>();
      await expect(deliverOnce(pending, "r1", words, unsure, async () => false, urgent)).rejects.toThrow("checking again");
      expect(pending.has("r1")).toBe(true);
    }
  });

  it("never says 'not confirmed' while the EMER's own send is still running, then one outcome", async () => {
    for (const locked of [PENDING_MS + 1_000, 3600_000]) {
      const pending = new Map<string, PendingAction>();
      const notices: string[] = [];
      const seen = new Set<string>();
      const check = (at: number) => settlePending(pending, seen, (_id, text) => notices.push(text), at);
      let hung: (e: Error) => void = () => {};
      let posts = 0;
      // The first request hangs while locked, then times out on unlocking; the second gets through.
      const post = () => (++posts === 1 ? new Promise<void>((_ok, fail) => (hung = fail)) : Promise.resolve());
      const sent = deliverOnce(pending, "r1", words, post, async () => false, true, () => 0);
      check(locked);
      expect(notices).toEqual([]);
      hung(new TeamError("No answer", true));
      await expect(sent).resolves.toBeUndefined();
      check(locked + 1);
      expect(notices).toEqual([]);
      expect(pending.size).toBe(0);
    }
  });

  it("says 'not confirmed' once if that send fails too, and its time is up", async () => {
    const pending = new Map<string, PendingAction>();
    const notices: string[] = [];
    const check = () => settlePending(pending, new Set(), (_id, text) => notices.push(text), PENDING_MS + 1);
    await expect(deliverOnce(pending, "r1", words, unsure, async () => false, true, () => 0)).rejects.toThrow("checking again");
    check();
    check();
    expect(notices).toEqual([words.failed]);
  });

  it("already confirmed by a retry: a late refusal of the first request isn't shown", async () => {
    const pending = new Map<string, PendingAction>();
    const notices: string[] = [];
    let refuse: (e: Error) => void = () => {};
    const post = () => new Promise<void>((_ok, fail) => (refuse = fail));
    const sent = deliverOnce(pending, "r1", words, post, async () => false, true);
    settlePending(pending, new Set(["r1"]), (_id, text) => notices.push(text));
    refuse(new TeamError("Not sent (400)."));
    await expect(sent).resolves.toBeUndefined();
    expect(notices).toEqual([words.ok]);
  });

  it("posts an unconfirmed action again until it shows up, then says it went", () => {
    const post = vi.fn(() => Promise.resolve());
    const pending = new Map<string, PendingAction>([["r1", { ...words, post, until: 100 }]]);
    const notices: string[] = [];
    const seen = new Set<string>();
    const check = () => settlePending(pending, seen, (_id, text) => notices.push(text), 50);
    check();
    expect(post).toHaveBeenCalledTimes(1);
    seen.add("r1");
    check();
    check();
    expect(notices).toEqual([words.ok]);
  });

  it("tells whoever sent it how it ended, so 'checking again' doesn't stay up", async () => {
    for (const arrived of [true, false]) {
      const pending = new Map<string, PendingAction>();
      const err = await deliverOnce(pending, "r1", words, unsure, async () => false, true, () => 0).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnconfirmedError);
      settlePending(pending, new Set(arrived ? ["r1"] : []), () => {}, PENDING_MS + 1);
      expect(await (err as UnconfirmedError).outcome).toBe(arrived);
    }
  });

  it("says it went if a team check confirmed it while its own send was failing", async () => {
    const pending = new Map<string, PendingAction>();
    const confirmedMeanwhile = async () => {
      settlePending(pending, new Set(["r1"]), () => {});
      return false;
    };
    await expect(deliverOnce(pending, "r1", words, unsure, confirmedMeanwhile, true)).resolves.toBeUndefined();
  });

  it("doesn't bring back an EMER already reported as not confirmed", async () => {
    const pending = new Map<string, PendingAction>();
    const reported = async () => {
      pending.delete("r1");
      return false;
    };
    await expect(deliverOnce(pending, "r1", words, unsure, reported, true)).rejects.toThrow("checking again");
    expect(pending.size).toBe(0);
  });
});

describe("the address that follows", () => {
  it("goes after the EMER, and once more if it fails", async () => {
    const order: string[] = [];
    let fail = true;
    await sendThenAddress(
      async () => void order.push("emer"),
      async () => "Holloway Road",
      async (a) => {
        order.push(a);
        if (fail) {
          fail = false;
          throw new Error("offline");
        }
      },
    );
    await settle();
    expect(order).toEqual(["emer", "Holloway Road", "Holloway Road"]);
  });

  it("isn't sent for a refused EMER, or when there's none", async () => {
    const address = vi.fn(() => Promise.resolve());
    const refused = sendThenAddress(() => Promise.reject(new Error("Put your callsign in first")), async () => "A Road", address);
    await expect(refused).rejects.toThrow("callsign");
    await sendThenAddress(() => Promise.resolve(), async () => null, address);
    await sendThenAddress(() => Promise.resolve(), () => Promise.reject(new Error("offline")), address);
    await settle();
    expect(address).not.toHaveBeenCalled();
  });

  const NOW = 1_800_000_000_000;
  const sig = (id: string, from: string, body: Partial<SignalBody>): Signal =>
    toSignal({ id, from, blob: "", at: NOW - 1000, expiresAt: NOW + 3600_000 }, { v: 1, cs: from, to: null, ...body }, "me", NOW)!;
  const spot = { lat: 51.55, lng: -0.11, label: "near Islington" };

  it("changes only the words on the same EMER or search: not its position, and not a second alert", () => {
    const list = withAddresses([
      sig("a", "ann", { sig: "emer", place: spot, rid: "r1" }),
      sig("b", "ann", { sig: "address", ref: "r1", place: { lat: 0, lng: 0, label: "Holloway Road" } }),
      sig("c", "bob", { sig: "search", place: spot, rid: "r2" }),
      sig("d", "bob", { sig: "address", ref: "r2", place: { ...spot, label: "Seven Sisters Road" } }),
    ]);
    const emers = liveEmers(list, NOW);
    expect(emers).toHaveLength(1);
    expect(emers[0]!.emer.id).toBe("a");
    expect(emers[0]!.emer.place).toEqual({ ...spot, label: "Holloway Road" });
    expect(liveSearches(list, "me", NOW)[0]!.search.place!.label).toBe("Seven Sisters Road");
  });

  it("is never kept longer than its EMER or search, however late it goes", () => {
    for (const sig of ["emer", "search"] as const) {
      const ends = NOW + SIGNAL_KEEP_MS[sig];
      for (let late = 0; late <= SIGNAL_KEEP_MS[sig] + 600_000; late += 30_000) {
        const keep = addressKeepMs(sig, NOW, NOW + late);
        if (keep == null) continue;
        // The server keeps nothing for less than a minute.
        expect(keep).toBeGreaterThanOrEqual(60_000);
        expect(NOW + late + keep).toBeLessThan(ends);
      }
      expect(addressKeepMs(sig, NOW, ends - 60_000)).toBeNull();
    }
    expect(addressKeepMs("emer", NOW, NOW)).toBe(59 * 60_000);
    // The phone's clock put back meanwhile: still no longer than the EMER.
    expect(addressKeepMs("emer", NOW, NOW - 3600_000)).toBe(59 * 60_000);
  });

  it("still joins its EMER when the team's code changes before it's sent", () => {
    const random = (n: number) => new Uint8Array(randomBytes(n));
    const old = normaliseCode(newTeamCode(random))!;
    const oldKey = teamKeys(old).key;
    const { code } = newCodeFor(old, [], random);
    const read = (id: string, blob: string, earlier: Uint8Array[]) =>
      toSignal({ id, from: "ann", blob, at: NOW - 1000, expiresAt: NOW + 3600_000 }, openMessage(teamKeys(code).key, earlier, blob), "me", NOW);
    // Both sealed with the code the EMER went out on: the sender hadn't moved yet.
    const emer = seal(oldKey, { v: 1, cs: "ann", to: null, sig: "emer", place: spot, rid: "r1" }, random);
    const address = seal(oldKey, { v: 1, cs: "ann", to: null, sig: "address", ref: "r1", place: { ...spot, label: "Holloway Road" } }, random);
    const list = withAddresses([read("a", emer, [oldKey])!, read("b", address, [oldKey])!]);
    expect(liveEmers(list, NOW)[0]!.emer.place!.label).toBe("Holloway Road");
    // Without the earlier code, neither opens.
    expect(read("b", address, [])).toBeNull();
  });

  it("is only taken from whoever sent the EMER", () => {
    const list = withAddresses([
      sig("a", "ann", { sig: "emer", place: spot, rid: "r1" }),
      sig("b", "bob", { sig: "address", ref: "r1", place: { ...spot, label: "Elsewhere" } }),
    ]);
    expect(list[0]!.place!.label).toBe("near Islington");
  });
});
