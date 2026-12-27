// The offline map keeps downloading while the app is off screen. It used to
// pause there, and on an iPhone leaving the app paused it twice ("inactive",
// then "background"): the second pause wiped the resume point, and coming back
// showed "Cannot restore task: DownloadPauseState has no resumeData" (27 Dec 2026).
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const source = readFileSync(join(__dirname, "..", "OfflineMapProvider.tsx"), "utf8");

describe("offline map download off screen", () => {
  it("never pauses the download when the app leaves the screen", () => {
    expect(source).not.toMatch(/\.pauseAsync\(/);
  });

  it("downloads the big file with the phone's background download", () => {
    expect(source).toMatch(/createDownloadTask\([^)]*sessionType: "background"/);
  });

  it("starts the file again when an old resume note can't be used", () => {
    expect(source).toMatch(/resumeAsync\(\);\s*\} catch \{/);
  });

  it("treats a stop while off screen as not a failure", () => {
    expect(source).toMatch(/AppState\.currentState !== "active"/);
  });
});
