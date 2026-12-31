import { describe, expect, it } from "vitest";

import { clearRegular, said, noteInUse } from "../regular";

const at = (iso: string) => Date.parse(iso);
function memory() {
  const m = new Map<string, string>();
  return { getSetting: (k: string) => m.get(k) ?? null, setSetting: (k: string, v: string) => void m.set(k, v) };
}

describe("used once, or came back", () => {
  it("says each thing once a week and once a month", () => {
    const store = memory();
    const mon = noteInUse(store, at("2027-01-04T20:00:00Z"));
    expect(mon).toEqual([{ period: "2027-01-04", uses: 1 }, { period: "2027-01", uses: 1 }]);
    said(store, mon);
    expect(noteInUse(store, at("2027-01-04T21:00:00Z"))).toEqual([]);
    // The rest of a night shift, past midnight, is still the one visit.
    expect(noteInUse(store, at("2027-01-05T07:00:00Z"))).toEqual([]);
    const tue = noteInUse(store, at("2027-01-05T20:00:00Z"));
    expect(tue).toEqual([{ period: "2027-01-04", uses: 2 }, { period: "2027-01", uses: 2 }]);
    said(store, tue);
    expect(noteInUse(store, at("2027-01-10T20:00:00Z"))).toEqual([]);
    expect(noteInUse(store, at("2027-01-11T20:00:00Z"))).toEqual([{ period: "2027-01-11", uses: 1 }]);
  });

  it("keeps it for next time when there was no answer", () => {
    const store = memory();
    noteInUse(store, at("2027-01-04T08:00:00Z"));
    expect(noteInUse(store, at("2027-01-05T08:00:00Z"))).toHaveLength(4);
  });

  it("copes with a clock put back, and something else saved there", () => {
    const store = memory();
    noteInUse(store, at("2027-01-09T08:00:00Z"));
    noteInUse(store, at("2027-01-05T08:00:00Z"));
    expect(noteInUse(store, at("2027-01-06T08:00:00Z"))).toHaveLength(4);
    store.setSetting("usageRegular", "{oops");
    expect(noteInUse(store, at("2027-01-06T08:00:00Z"))).toHaveLength(2);
    clearRegular(store);
    expect(noteInUse(store, at("2027-01-06T08:00:00Z"))).toHaveLength(2);
  });
});
