import { describe, expect, it } from "vitest";

import { whereStaysOpen, wherePanelMaxHeight } from "../wherePanel";

const search = { focused: true, results: false };

describe("Where am I closes when it's in the way (PM desk check, 30 Nov)", () => {
  it("closes on leaving the Search tab, so it isn't there after a route or another tab", () => {
    expect(whereStaysOpen(true, search, { focused: false, results: false })).toBe(false);
    // Back on Search: still closed.
    expect(whereStaysOpen(false, { focused: false, results: false }, search)).toBe(false);
  });

  it("closes when search results appear", () => {
    expect(whereStaysOpen(true, search, { focused: true, results: true })).toBe(false);
  });

  it("stays open when opened over results already showing, and while nothing changes", () => {
    const results = { focused: true, results: true };
    expect(whereStaysOpen(true, results, results)).toBe(true);
    expect(whereStaysOpen(true, search, search)).toBe(true);
  });

  it("keeps its Close below the search box on a small screen", () => {
    // 360×740 Android with the search box taking 120 px.
    expect(wherePanelMaxHeight(740, 120)).toBe(612);
    // Never squashed to nothing.
    expect(wherePanelMaxHeight(300, 200)).toBe(240);
  });
});
