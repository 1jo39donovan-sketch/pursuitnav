// The iPhone build declares only what the app uses: location while in use,
// no motion, no background modes from the Android-only driving service.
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
  it("asks for location only while in use, and not for motion", () => {
    expect(location?.[1].locationWhenInUsePermission).toEqual(expect.any(String));
    expect(location?.[1].locationAlwaysPermission).toBe(false);
    expect(location?.[1].locationAlwaysAndWhenInUsePermission).toBe(false);
    expect(location?.[1].motionUsagePermission).toBe(false);
    expect(location?.[1].isIosBackgroundLocationEnabled).toBeFalsy();
  });

  it("drops the background fetch mode the task manager adds", () => {
    expect(plugins).toContain("./plugins/withoutIosBackgroundFetch");
    expect(withoutFetch({ UIBackgroundModes: ["fetch"] })).toEqual({});
    expect(withoutFetch({ UIBackgroundModes: ["fetch", "audio"] })).toEqual({ UIBackgroundModes: ["audio"] });
    expect(withoutFetch({ CFBundleName: "BlueRoute" })).toEqual({ CFBundleName: "BlueRoute" });
  });
});
