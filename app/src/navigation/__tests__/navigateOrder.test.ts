// The navigation screen clears old speech before its first callout, not after
// (it cancelled the opening prompt and first turn: review of 27 Dec 2026,
// finding 3), and a held End press can't count as both taps (finding 36).
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const source = readFileSync(join(__dirname, "..", "..", "app", "navigate.tsx"), "utf8");

describe("navigation screen", () => {
  it("clears routine speech before the callouts' effect runs", () => {
    const clear = source.indexOf("clearRoutine();\n    onSpeech(");
    const callouts = source.indexOf("const callout = nextCallout(");
    expect(clear).toBeGreaterThan(0);
    expect(callouts).toBeGreaterThan(clear);
  });

  it("never cuts off an EMER when opening or closing", () => {
    expect(source).not.toMatch(/useEffect\(\(\) => \{\s*hush\(\);/);
  });

  it("ignores the release of the touch that armed End", () => {
    expect(source).toMatch(/onPress=\{\(\) => \{\s*if \(!touching\.current\) endTap\(\);/);
  });
});
