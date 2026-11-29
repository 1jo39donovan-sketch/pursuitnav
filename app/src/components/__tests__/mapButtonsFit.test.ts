import { describe, expect, it } from "vitest";

import { fitButtons, type MapButton } from "../mapButtonsFit";

const ALL: MapButton[] = ["view", "compass", "day", "where", "zoom"];

describe("map buttons on a small map (PM's store-screenshot review, 28 Nov)", () => {
  it("shows them all when there's room, or the room isn't known yet", () => {
    expect(fitButtons(ALL, 600)).toEqual(new Set(ALL));
    expect(fitButtons(ALL, null)).toEqual(new Set(ALL));
  });

  it("leaves out zoom, then the view, then day/night, never Where or the compass", () => {
    expect(fitButtons(ALL, 300)).toEqual(new Set(["view", "compass", "day", "where"]));
    expect(fitButtons(ALL, 200)).toEqual(new Set(["compass", "day", "where"]));
    expect(fitButtons(ALL, 120)).toEqual(new Set(["compass", "where"]));
    expect(fitButtons(ALL, 10)).toEqual(new Set(["compass", "where"]));
  });
});
