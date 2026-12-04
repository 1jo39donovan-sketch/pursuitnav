import { describe, expect, it } from "vitest";

import { openStandDown, standDownQuestion, standDownTarget } from "../standDown";
import type { EmerState } from "../signals";

const emer = (id: string, who: string, label: string): EmerState =>
  ({ emer: { id, place: { lat: 51.5, lng: -0.1, label } }, who, responders: [], imResponding: false }) as unknown as EmerState;

describe("the stand-down confirm stays on its EMER (H2)", () => {
  const a = emer("a", "TEST-6", "Upper Street");
  const b = emer("b", "TEST-2", "Holloway Road");

  it("names the EMER it's for", () => {
    expect(standDownQuestion(a)).toBe("Stand down EMER TEST-6, Upper Street?");
  });

  it("closes when another EMER is added above it: never stands down B", () => {
    const confirm = openStandDown("a", [a]);
    expect(standDownTarget(confirm, [a])?.emer.id).toBe("a");
    // B arrives above A while the confirm is open.
    expect(standDownTarget(confirm, [b, a])).toBeNull();
  });

  it("closes when its EMER ends or the order changes", () => {
    const confirm = openStandDown("a", [a, b]);
    expect(standDownTarget(confirm, [b])).toBeNull();
    expect(standDownTarget(confirm, [b, a])).toBeNull();
    expect(standDownTarget(null, [a])).toBeNull();
  });
});
