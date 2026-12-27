// Account → "About this app": the words only (build.ts fills in the values).
/**
 * What Account → "About this app" shows, so a tester can say exactly what's
 * running, and whether an over-the-air update has arrived (Josh couldn't find
 * the build reference, 27 Dec 2026).
 */
export function aboutApp(a: {
  version: string;
  buildId: string;
  platform: string;
  updatesOn: boolean;
  embedded: boolean;
  updateDate: Date | null;
}): { summary: string; rows: Array<[string, string]> } {
  const running =
    a.platform === "web"
      ? "The website (always the latest)"
      : !a.updatesOn || a.embedded
        ? "As installed (no update yet)"
        : a.updateDate
          ? `Update of ${a.updateDate.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`
          : "An update";
  return {
    summary: `Version ${a.version} · ${a.buildId}`,
    rows: [
      ["Version", a.version],
      ["Build", a.buildId],
      ["Running", running],
    ],
  };
}

