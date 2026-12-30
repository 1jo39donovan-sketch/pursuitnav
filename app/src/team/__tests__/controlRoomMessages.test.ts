// Control-room messages (PR E2, 28 Dec 2026): "Received", caution types, and
// cautions shown at a destination before setting off.
import { describe, expect, it } from "vitest";

import {
  ACK_DUE_MS,
  ackState,
  ackedByMe,
  cautionLine,
  cautionsAt,
  cautionTypes,
  spokenArrival,
  toAck,
  toMessage,
  type SealedMessage,
  type TeamMessage,
} from "../messages";

const NOW = 1_000_000_000;
const sealed = (id: string, from: string, at = NOW): SealedMessage => ({ id, from, blob: "", at, expiresAt: NOW + 3600_000 });
const place = { lat: 51.55, lng: -0.12, label: "12 Example Road" };

function msg(over: Partial<TeamMessage>): TeamMessage {
  return {
    v: 1,
    kind: "caution",
    cs: "DESK1",
    to: null,
    text: "",
    place,
    id: "m1",
    from: "desk",
    at: NOW,
    expiresAt: NOW + 3600_000,
    mine: false,
    ...over,
  };
}

describe("caution types", () => {
  it("keeps a known type on a caution and drops an unknown one", () => {
    const body = { v: 1, kind: "caution", cs: "DESK1", to: null, text: "rear door", place, tag: "dog" };
    expect(toMessage(sealed("m1", "desk"), body, "crew", NOW)?.tag).toBe("dog");
    expect(toMessage(sealed("m1", "desk"), { ...body, tag: "made-up" }, "crew", NOW)?.tag).toBeUndefined();
    expect(toMessage(sealed("m1", "desk"), { ...body, kind: "go", tag: "dog" }, "crew", NOW)?.tag).toBeUndefined();
  });

  it("says and shows the type", () => {
    const m = msg({ tag: "weapons", text: "Two males, rear door" });
    expect(spokenArrival(m)).toMatch(/Caution, weapons, at 12 Example Road/);
    expect(cautionLine(m)).toBe("Weapons. Two males, rear door");
    expect(cautionLine(msg({ tag: "dog" }))).toBe("Dangerous dog");
  });
});

describe("Received", () => {
  it("is read as a receipt and never shown as a message", () => {
    const body = { v: 1, kind: "ack", cs: "B21", to: "desk", ref: "m1" };
    expect(toAck(sealed("a1", "crew"), body, NOW)).toEqual({ ref: "m1", from: "crew", cs: "B21", at: NOW });
    expect(toMessage(sealed("a1", "crew"), body, "desk", NOW)).toBeNull();
    expect(toAck(sealed("m1", "desk"), { v: 1, kind: "caution", cs: "DESK1", text: "x", place }, NOW)).toBeNull();
  });

  it("tells the sender who has confirmed", () => {
    const m = msg({ mine: true });
    const acks = [
      { ref: "m1", from: "crew1", cs: "B21", at: NOW },
      { ref: "m1", from: "crew2", cs: "C3", at: NOW },
      { ref: "other", from: "crew3", cs: "D4", at: NOW },
    ];
    expect(ackState(m, acks, NOW)).toEqual({ confirmedBy: ["B21", "C3"], overdue: false });
  });

  it("flags a message to one callsign that hasn't been confirmed in time", () => {
    const m = msg({ mine: true, to: "crew1", toCs: "B21" });
    expect(ackState(m, [], NOW + ACK_DUE_MS - 1)?.overdue).toBe(false);
    expect(ackState(m, [], NOW + ACK_DUE_MS + 1)?.overdue).toBe(true);
    // Someone else confirming doesn't count for B21.
    expect(ackState(m, [{ ref: "m1", from: "crew2", cs: "C3", at: NOW }], NOW + ACK_DUE_MS + 1)?.overdue).toBe(true);
    expect(ackState(m, [{ ref: "m1", from: "crew1", cs: "B21", at: NOW }], NOW + ACK_DUE_MS + 1)?.overdue).toBe(false);
  });

  it("isn't asked for on notes or on someone else's message", () => {
    expect(ackState(msg({ mine: true, kind: "note", place: undefined }), [], NOW)).toBeNull();
    expect(ackState(msg({ mine: false }), [], NOW)).toBeNull();
  });

  it("knows when this phone has already confirmed", () => {
    expect(ackedByMe(msg({}), [{ ref: "m1", from: "crew1", cs: "B21", at: NOW }], "crew1")).toBe(true);
    expect(ackedByMe(msg({}), [], "crew1")).toBe(false);
  });
});

describe("cautions at the destination", () => {
  it("finds cautions within 100 m of where the crew is going, newest first", () => {
    const near = msg({ id: "near", at: NOW - 1000, place: { ...place, lat: place.lat + 0.0005 } });
    const nearer = msg({ id: "newer", at: NOW, place });
    const far = msg({ id: "far", place: { ...place, lat: place.lat + 0.01 } });
    const note = msg({ id: "note", kind: "note", place: undefined });
    expect(cautionsAt([near, far, note, nearer], place).map((m) => m.id)).toEqual(["newer", "near"]);
  });

  it("keeps every one of a long list, the oldest too", () => {
    const five = [1, 2, 3, 4, 5].map((n) => msg({ id: `c${n}`, at: NOW - n * 1000, place }));
    expect(cautionsAt(five, place).map((m) => m.id)).toEqual(["c1", "c2", "c3", "c4", "c5"]);
  });

  it("names every type in a long list, however old", () => {
    const tags = ["dog", undefined, "dog", "hazard", "weapons"] as const;
    const list = tags.map((tag, n) => msg({ id: `c${n}`, at: NOW - n * 1000, place, tag }));
    expect(cautionTypes(list)).toBe("Weapons, Dangerous dog ×2, Hazard, 1 other");
    expect(cautionTypes([msg({ tag: undefined })])).toBe("1 other");
  });
});
