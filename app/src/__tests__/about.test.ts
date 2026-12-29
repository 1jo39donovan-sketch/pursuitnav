// Account → "About this app" says what's running, and whether an
// over-the-air update has arrived (Josh couldn't find the build, 27 Dec 2026).
import { describe, expect, it } from "vitest";

import { aboutApp } from "../about";

const base = { version: "1.0.0", buildId: "6f85f12 27 Dec 2026", platform: "ios", updatesOn: true };

describe("About this app", () => {
  it("shows the version and build on the heading", () => {
    expect(aboutApp({ ...base, embedded: true, updateDate: null }).summary).toBe("Version 1.0.0 · 6f85f12 27 Dec 2026");
  });

  it("says when the phone is running an over-the-air update", () => {
    const rows = aboutApp({ ...base, embedded: false, updateDate: new Date("2026-12-27T11:49:00Z") }).rows;
    expect(rows).toContainEqual(["Running", "Update of 27 Dec 2026"]);
  });

  it("says when it's still the installed build", () => {
    expect(aboutApp({ ...base, embedded: true, updateDate: null }).rows).toContainEqual(["Running", "As installed (no update yet)"]);
    expect(aboutApp({ ...base, updatesOn: false, embedded: false, updateDate: null }).rows).toContainEqual([
      "Running",
      "As installed (no update yet)",
    ]);
  });

  it("says the website is always the latest", () => {
    expect(aboutApp({ ...base, platform: "web", embedded: true, updateDate: null }).rows).toContainEqual([
      "Running",
      "The website (always the latest)",
    ]);
  });
});
