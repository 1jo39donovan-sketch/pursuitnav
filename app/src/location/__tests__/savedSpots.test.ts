import { describe, expect, it } from "vitest";

import { addSpot, loadSpots, SAVED_SPOTS_MAX, saveSpots, savedSpotsHeading, settleAddresses, spotText, type SavedSpot } from "../savedSpots";

const spot = (n: number): SavedSpot => ({
  address: `${n} Caledonian Road`,
  postcode: "N1 9DT",
  postcodeNote: null,
  borough: "Islington",
  grid: "TQ 30634 83480",
  latLng: "51.53220, -0.12010",
  accuracyM: 6,
  at: Date.UTC(2026, 10, 26, 14, 5, 10) + n,
  savedAt: Date.UTC(2026, 10, 26, 14, 5, 12) + n * 60_000,
});

const memory = () => {
  const m = new Map<string, string>();
  return { getSetting: (k: string) => m.get(k) ?? null, setSetting: (k: string, v: string) => void m.set(k, v) };
};

describe("saved spots (Where am I → Save spot, for arrest notes)", () => {
  it("keeps the last five, newest first", () => {
    let list: SavedSpot[] = [];
    for (let n = 1; n <= 7; n++) list = addSpot(list, spot(n));
    expect(list).toHaveLength(SAVED_SPOTS_MAX);
    expect(list.map((s) => s.address)).toEqual([7, 6, 5, 4, 3].map((n) => `${n} Caledonian Road`));
  });

  it("survives closing the app: kept on the phone", () => {
    const store = memory();
    saveSpots(store, [spot(2), spot(1)]);
    expect(loadSpots(store).map((s) => s.address)).toEqual(["2 Caledonian Road", "1 Caledonian Road"]);
  });

  it("ignores anything damaged rather than crash", () => {
    const store = memory();
    store.setSetting("savedSpots", "{not json");
    expect(loadSpots(store)).toEqual([]);
    store.setSetting("savedSpots", JSON.stringify([{ address: "no time" }, spot(1)]));
    expect(loadSpots(store)).toHaveLength(1);
  });

  it("shares with the date and time saved, the address, grid reference and position", () => {
    const text = spotText(spot(1));
    expect(text).toMatch(/^Saved location \(BlueRoute\), .*26 Nov/);
    expect(text).toContain("1 Caledonian Road, N1 9DT, Islington");
    expect(text).toContain("OS grid TQ 30634 83480");
    expect(text).toContain("51.53220, -0.12010 (±6 m");
  });
});

describe("a spot saved before its address arrived (PM desk test, 28 Nov)", () => {
  const pending = (): SavedSpot => ({
    ...spot(1),
    address: null,
    postcode: "N7 8HF",
    postcodeNote: "nearest postcode centre, 40 m away",
    addressPending: true,
  });

  it("gets the address when the lookup for that spot answers", () => {
    const [s] = settleAddresses([pending()], {
      lat: 51.5322,
      lng: -0.1201,
      address: "≈ 237 Holloway Road",
      postcode: "N7 8HG",
    });
    expect(s).toMatchObject({ address: "≈ 237 Holloway Road", postcode: "N7 8HG", postcodeNote: null });
    expect(s!.addressPending).toBeUndefined();
  });

  it("stops waiting, unchanged, if there's no answer or it's for somewhere else", () => {
    const [none] = settleAddresses([pending()], { lat: 51.5322, lng: -0.1201, address: null, postcode: null });
    expect(none).toMatchObject({ address: null, postcode: "N7 8HF" });
    expect(none!.addressPending).toBeUndefined();
    const [far] = settleAddresses([pending()], { lat: 51.54, lng: -0.1201, address: "1 Elsewhere Road", postcode: "N7 0AA" });
    expect(far!.address).toBeNull();
    expect(far!.addressPending).toBeUndefined();
  });

  it("leaves spots that already had their address alone", () => {
    const list = [spot(2)];
    expect(settleAddresses(list, { lat: 51.5322, lng: -0.1201, address: "x", postcode: null })).toBe(list);
  });
});

describe("the saved-spots heading says plainly that 5 is the most kept (PM, 30 Nov)", () => {
  it("counts the spots and gives the limit", () => {
    expect(savedSpotsHeading(1)).toBe("1 saved spot, newest first (up to 5 kept)");
    expect(savedSpotsHeading(2)).toBe("2 saved spots, newest first (up to 5 kept)");
  });

  it("says what happens to the oldest once full", () => {
    expect(savedSpotsHeading(5)).toBe("5 saved spots, newest first (the most kept: saving another removes the oldest)");
  });
});
