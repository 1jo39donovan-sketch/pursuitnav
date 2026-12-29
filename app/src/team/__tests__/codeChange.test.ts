import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { newCodeFor, openEarlierCodes, openMessage, openNewCode, phonesIn, whoComes, type TeamPhone } from "../codeChange";
import { newTeamCode, normaliseCode, seal, teamKeys } from "../crypto";

const random = (n: number) => new Uint8Array(randomBytes(n));
const code = () => normaliseCode(newTeamCode(random))!;
const NOW = 1_000_000;
const phone = (memberId: string, callsign: string, updatedAt = NOW, me = false): TeamPhone => ({
  memberId,
  callsign,
  me,
  updatedAt,
});

describe("a new team code", () => {
  it("opens with the old code, and brings the earlier codes with it", () => {
    const first = code();
    const second = newCodeFor(first, [], random);
    expect(openNewCode(teamKeys(first).key, second.sealedCode)).toBe(second.code);
    expect(second.to).toBe(teamKeys(second.code).teamId);
    const third = newCodeFor(second.code, [first], random);
    const key = teamKeys(third.code).key;
    expect(openEarlierCodes(key, third.before)).toEqual([second.code, first]);
    // Neither opens with anything else, and a missing or odd one is nothing.
    expect(openNewCode(teamKeys(code()).key, second.sealedCode)).toBeNull();
    expect(openEarlierCodes(teamKeys(first).key, third.before)).toEqual([]);
    expect(openEarlierCodes(key, undefined)).toEqual([]);
    expect(openNewCode(key, seal(key, { v: 1, code: "nonsense" }, random))).toBeNull();
  });

  it("messages from before the change still open", () => {
    const [old, now] = [teamKeys(code()).key, teamKeys(code()).key];
    const before = seal(old, { sig: "emer" }, random);
    const after = seal(now, { sig: "emer-end" }, random);
    expect(openMessage(now, [old], before)).toEqual({ sig: "emer" });
    expect(openMessage(now, [old], after)).toEqual({ sig: "emer-end" });
    expect(openMessage(now, [], before)).toBeNull();
  });

  it("stays within what the server takes, however often the code changes", () => {
    const many = Array.from({ length: 60 }, code);
    const next = newCodeFor(code(), many, random);
    expect(next.before.length).toBeLessThan(4000);
    expect(next.sealedCode.length).toBeLessThan(4000);
  });
});

describe("who's in the team, and who moves", () => {
  it("lists phones it can read, and counts the rest", () => {
    const key = teamKeys(code()).key;
    const m = (memberId: string, blob: string) => ({ memberId, blob, updatedAt: 5 });
    const { phones, unknown } = phonesIn(
      key,
      [
        m("a", seal(key, { v: 1, cs: "NI-21", hidden: true }, random)),
        m("b", seal(key, { v: 1 }, random)),
        m("c", seal(teamKeys(code()).key, { v: 1, cs: "NI-31" }, random)),
        m("d", "not sealed"),
      ],
      "a",
    );
    expect(phones).toEqual([{ memberId: "a", callsign: "NI-21", me: true, updatedAt: 5 }]);
    expect(unknown).toBe(3);
  });

  it("a new code: everyone, and phones that had dropped off", () => {
    const here = [phone("me", "NI-1", NOW, true), phone("a", "NI-2")];
    expect(whoComes(here, [phone("a", "NI-2", 0), phone("b", "NI-3", 0)], null, NOW)).toEqual(["a", "b"]);
  });

  it("removing someone: not them, nor an entry they left behind", () => {
    const gone = phone("x", "NI 31");
    const here = [phone("me", "NI-1", NOW, true), gone, phone("old", "ni-31", NOW - 5 * 60_000), phone("a", "NI-2")];
    expect(whoComes(here, [phone("older", "NI-31", 0), phone("b", "NI-3", 0)], gone, NOW)).toEqual(["a", "b"]);
  });

  it("another phone still updating under the same callsign stays", () => {
    const gone = phone("x", "NI-31");
    expect(whoComes([gone, phone("y", "NI-31")], [], gone, NOW)).toEqual(["y"]);
  });
});
