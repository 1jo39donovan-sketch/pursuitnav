import { describe, expect, it } from "vitest";

import { answered, count, emerBand, EVIDENCE_KEY, hasPending, installId, pending, resetInstallId, sent, stillToAsk, EVIDENCE_ON_KEY, type SettingsStore } from "../events";

const memory = (): SettingsStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getSetting: (k) => data.get(k) ?? null, setSetting: (k, v) => void data.set(k, v) };
};
let n = 0;
const randomHex = () => (++n).toString(16).padStart(32, "0");

describe("install ID", () => {
  it("is made once and kept", () => {
    const store = memory();
    const id = installId(store, randomHex);
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(installId(store, randomHex)).toBe(id);
  });

  it("can be reset to a new one", () => {
    const store = memory();
    const id = installId(store, randomHex);
    const fresh = resetInstallId(store, randomHex);
    expect(fresh).not.toBe(id);
    expect(installId(store, randomHex)).toBe(fresh);
  });
});

describe("event counts", () => {
  it("are kept until sent, and only what was sent is taken off", () => {
    const store = memory();
    count(store, "navigation");
    count(store, "navigation");
    count(store, "timeout");
    const report = pending(store);
    expect(report).toEqual({ navigation: 2, timeout: 1 });
    count(store, "pursuit"); // while the report was on its way
    sent(store, report);
    expect(pending(store)).toEqual({ pursuit: 1 });
    sent(store, { pursuit: 1 });
    expect(hasPending(pending(store))).toBe(false);
  });

  it("hold nothing but the numbers", () => {
    const store = memory();
    count(store, "pursuit");
    expect([...store.data.keys()]).toEqual(["usagePending"]);
    expect(JSON.parse(store.data.get("usagePending")!)).toEqual({ pursuit: 1 });
  });

  it("are capped while there's no signal", () => {
    const store = memory();
    for (let i = 0; i < 1200; i++) count(store, "timeout");
    expect(pending(store).timeout).toBe(1000);
  });

  it("keep evidence apart from the rest", () => {
    const store = memory();
    count(store, "navigation");
    count(store, "navigation", EVIDENCE_KEY);
    count(store, "pursuit", EVIDENCE_KEY);
    sent(store, { navigation: 1 }, EVIDENCE_KEY);
    expect(pending(store)).toEqual({ navigation: 1 });
    expect(pending(store, EVIDENCE_KEY)).toEqual({ pursuit: 1 });
  });

  it("band how long an EMER took, with a slow phone clock as no time", () => {
    expect([-5_000, 10_000, 10_001, 60_000, 60_001].map(emerBand)).toEqual(["emerIn10s", "emerIn10s", "emerIn30s", "emerIn60s", "emerLater"]);
  });
});

describe("the evidence question", () => {
  it("is asked until it's answered, either way", () => {
    const store = memory();
    expect(stillToAsk(store)).toBe(true);
    answered(store);
    expect(stillToAsk(store)).toBe(false);
  });

  it("isn't asked of someone who already switched it on", () => {
    const store = memory();
    store.setSetting(EVIDENCE_ON_KEY, "1");
    expect(stillToAsk(store)).toBe(false);
  });
});
