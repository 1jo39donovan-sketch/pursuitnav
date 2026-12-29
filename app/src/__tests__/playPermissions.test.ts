import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");
const app = JSON.parse(readFileSync(join(root, "app.json"), "utf8")).expo;
const locationPlugin = app.plugins.find((p: unknown) => Array.isArray(p) && p[0] === "expo-location")[1];

// Google Play: location only while in use, the "directions on" notice can show
// on Android 13+, and the screen-off service starts only on Start pursuit or directions.
describe("Play permissions", () => {
  it("declares notifications, and never background location", () => {
    expect(app.android.permissions).toContain("POST_NOTIFICATIONS");
    // expo-task-manager hands each screen-off position to Android's job
    // scheduler as a job kept across restarts, which Android refuses (and
    // the app crashes on the first position) without this (emulator, 6 Dec).
    expect(app.android.permissions).toContain("RECEIVE_BOOT_COMPLETED");
    expect(app.android.permissions).not.toContain("ACCESS_BACKGROUND_LOCATION");
    expect(locationPlugin.isAndroidBackgroundLocationEnabled).toBe(false);
    expect(locationPlugin.locationAlwaysPermission).toBe(false);
  });

  it("starts the Pursuit service only once a pursuit is started, not on opening the tab", () => {
    const src = readFileSync(join(root, "src", "app", "(tabs)", "pursuit.tsx"), "utf8");
    const calls = src.match(/useDrivingService\([^)]*\)/g);
    expect(calls).toEqual(['useDrivingService("pursuit", started && !simulated)']);
    expect(src).toContain("useState(false)");
  });

  it("asks for notifications before the service starts", () => {
    const src = readFileSync(join(root, "src", "location", "drivingService.ts"), "utf8");
    expect(src.indexOf("askNotifications()")).toBeGreaterThan(-1);
    expect(src.indexOf("askNotifications()")).toBeLessThan(src.indexOf("startLocationUpdatesAsync"));
  });

  it("keeps duty to a signed-on team member, with its own notice", () => {
    const team = readFileSync(join(root, "src", "team", "TeamProvider.tsx"), "utf8");
    expect(team).toContain("const onDuty = onDutyNow({ code, signedOff, status });");
    expect(team).toContain("useDutyService(onDuty);");
    const service = readFileSync(join(root, "src", "location", "drivingService.ts"), "utf8");
    expect(service).toContain('title: "BlueRoute: on duty"');
  });
});
