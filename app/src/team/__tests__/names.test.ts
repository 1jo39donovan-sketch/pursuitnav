import { describe, expect, it } from "vitest";

import { asVehicles, byLabel, callsignsInUse, matches, signature, whoLabel } from "../names";

describe("names and callsigns", () => {
  it("signs with the callsign, or the person's own name on none", () => {
    expect(signature(" NI-31 ", "4471")).toEqual({ cs: "NI-31", n: "4471" });
    expect(signature("", "4471")).toEqual({ cs: "4471", n: "4471" });
    expect(signature("NI-31", "")).toEqual({ cs: "NI-31" });
  });
  it("shows both, and one only once", () => {
    expect(whoLabel({ callsign: "NI-31", name: "4471" })).toBe("4471 · NI-31");
    expect(whoLabel({ callsign: "4471", name: "4471" })).toBe("4471");
    expect(byLabel({ cs: "NI-31", n: "4471" })).toBe("NI-31 (4471)");
    expect(byLabel({ cs: "NI-31" })).toBe("NI-31");
  });
  it("puts everyone on one callsign together, however it's typed", () => {
    const on = callsignsInUse([
      { memberId: "a", callsign: "NI-31", name: "4471" },
      { memberId: "b", callsign: "ni 31", name: "5502" },
      { memberId: "c", callsign: "6613", name: "6613" },
      { memberId: "d", callsign: "NI-32", name: "7001", signedOff: true },
      { memberId: "e", callsign: "No callsign" },
    ]);
    expect(on).toEqual([{ callsign: "NI-31", names: ["4471", "5502"], memberIds: ["a", "b"] }]);
  });
  it("finds one person by name or callsign", () => {
    const p = { callsign: "NI-31", name: "4471" };
    expect(matches(p, "447")).toBe(true);
    expect(matches(p, "ni31")).toBe(true);
    expect(matches(p, "9")).toBe(false);
    expect(matches(p, " ")).toBe(false);
  });
  it("draws a vehicle once, and someone away from it apart", () => {
    const p = (name: string | undefined, callsign: string, x: number, me = false) => ({ name, callsign, x, me });
    const draw = (l: ReturnType<typeof p>[]) => asVehicles(l, (a, b) => Math.abs(a.x - b.x)).map((v) => v.label);
    expect(draw([p("1", "NI-31", 0), p("2", "NI-31", 20), p("3", "NI-31", 500)])).toEqual(["NI-31", "3 · NI-31"]);
    expect(draw([p("2", "NI-31", 20), p("1", "NI-31", 0, true)])).toEqual([]);
    // A 12-hour team has no names: each phone is drawn, as before.
    expect(draw([p(undefined, "NI-31", 0), p(undefined, "NI-31", 20)])).toEqual(["NI-31", "NI-31"]);
  });
});
