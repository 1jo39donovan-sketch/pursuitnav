// The iPhone build declares only what the app uses: location while in use,
// no background modes from the Android-only driving service. Motion text is
// there only because Apple insists (expo-location's native code can ask).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");
type Plugin = string | [string, Record<string, unknown>];
const plugins: Plugin[] = JSON.parse(readFileSync(join(root, "app.json"), "utf8")).expo.plugins;
const { withoutFetch } = createRequire(__filename)(join(root, "plugins", "withoutIosBackgroundFetch.js"));
const location = plugins.find((p): p is [string, Record<string, unknown>] => Array.isArray(p) && p[0] === "expo-location");

describe("iOS Info.plist", () => {
  it("asks for location only while in use, and says motion isn't used", () => {
    expect(location?.[1].locationWhenInUsePermission).toEqual(expect.any(String));
    expect(location?.[1].locationAlwaysPermission).toBe(false);
    expect(location?.[1].locationAlwaysAndWhenInUsePermission).toBe(false);
    expect(location?.[1].motionUsagePermission).toMatch(/doesn't use motion/);
    expect(location?.[1].isIosBackgroundLocationEnabled).toBeFalsy();
  });

  it("drops the background fetch mode the task manager adds", () => {
    expect(plugins).toContain("./plugins/withoutIosBackgroundFetch");
    expect(withoutFetch({ UIBackgroundModes: ["fetch"] })).toEqual({});
    expect(withoutFetch({ UIBackgroundModes: ["fetch", "audio"] })).toEqual({ UIBackgroundModes: ["audio"] });
    expect(withoutFetch({ CFBundleName: "BlueRoute" })).toEqual({ CFBundleName: "BlueRoute" });
  });
});

// The check the iOS workflow runs on the generated and the built Info.plist.
const { plistProblems, usageTexts } = createRequire(__filename)(join(root, "scripts", "check-ios-plist.js"));

describe("Info.plist check", () => {
  const text = usageTexts(root);
  const good = {
    NSLocationWhenInUseUsageDescription: text.whenInUse,
    NSMotionUsageDescription: text.motion,
    ITSAppUsesNonExemptEncryption: false,
  };

  it("passes what the app should declare", () => {
    expect(plistProblems(good, text)).toEqual([]);
    expect(plistProblems({ ...good, NSLocalNetworkUsageDescription: "dev" }, text)).toEqual([]);
  });

  it("fails background modes, missing or changed motion text, always location and other wording", () => {
    const { NSMotionUsageDescription: _, ...noMotion } = good;
    expect(plistProblems({ ...good, UIBackgroundModes: ["fetch"] }, text)).toHaveLength(1);
    expect(plistProblems(noMotion, text)).toHaveLength(1);
    expect(plistProblems({ ...good, NSMotionUsageDescription: "Allow BlueRoute to detect your motion" }, text)).toHaveLength(1);
    expect(plistProblems({ ...good, NSLocationAlwaysAndWhenInUseUsageDescription: "x" }, text)).toHaveLength(1);
    expect(plistProblems({ ...good, NSLocationWhenInUseUsageDescription: "For police only" }, text)).toHaveLength(1);
    expect(plistProblems({ ...good, NSCameraUsageDescription: "x" }, text)).toHaveLength(1);
  });

  it("fails local network access in a Release build only", () => {
    const withDev = { ...good, NSLocalNetworkUsageDescription: "dev" };
    expect(plistProblems(withDev, text, { release: true })).toHaveLength(1);
  });
});
