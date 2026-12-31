import { describe, expect, it } from "vitest";

import type { SettingsStore } from "../events";
import { clearUsed, countUsed, pendingUsed, sentUsed, setup } from "../used";

const memory = (): SettingsStore => {
  const data = new Map<string, string>();
  return { getSetting: (k) => data.get(k) ?? null, setSetting: (k, v) => void data.set(k, v) };
};

describe("what was used", () => {
  it("is kept until sent, and only what was sent is taken off", () => {
    const store = memory();
    countUsed(store, "route", "Islington");
    countUsed(store, "feature", "whereAmI");
    const report = pendingUsed(store);
    expect(report).toEqual({ route: { Islington: 1 }, feature: { whereAmI: 1 } });
    countUsed(store, "feature", "whereAmI");
    sentUsed(store, report);
    expect(pendingUsed(store)).toEqual({ feature: { whereAmI: 1 } });
    clearUsed(store);
    expect(pendingUsed(store)).toEqual({});
  });

  it("reads the areas picked and the settings on, with the app's own defaults", () => {
    const store = memory();
    expect(setup(store).filter).toEqual([]);
    expect(setup(store).setting).toContain("policeOnMap");
    expect(setup(store).setting).not.toContain("largeText");
    store.setSetting("boroughs", '["Islington"]');
    store.setSetting("policeOnMap", "0");
    store.setSetting("mapLook", "satellite");
    expect(setup(store).filter).toEqual(["Islington"]);
    expect(setup(store).setting).toContain("satellite");
    expect(setup(store).setting).not.toContain("policeOnMap");
  });
});
