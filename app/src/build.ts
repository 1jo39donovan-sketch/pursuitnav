// Which build this is. BUILD_ID is set by each workflow when it bundles the
// app's code (short commit and date), so Session can say exactly what's
// running. A store build (App Store, Google Play) takes its updates on the
// "store" channel; the channel is part of the native build, so it holds
// across over-the-air updates, unlike anything baked into the code.
import Constants from "expo-constants";
import * as Updates from "expo-updates";

import { aboutApp } from "./about";
import { Platform } from "react-native";

export const BUILD_ID = process.env.EXPO_PUBLIC_BUILD_ID || "local build";

export const STORE_BUILD = Platform.OS !== "web" && Updates.channel === "store";

/**
 * Session as a store build shows it ("Demo drive", no field-test tools). On
 * the web only when the store screenshots ask for it (store/take-screenshots.mjs
 * sets storeLook in the saved settings), so those pictures match what the
 * stores' users see (PM's review, 28 Nov).
 */
export const STORE_LOOK = STORE_BUILD || (Platform.OS === "web" && webStoreLook());

function webStoreLook(): boolean {
  try {
    return JSON.parse(globalThis.localStorage?.getItem("blueroute:settings") ?? "{}").storeLook === "1";
  } catch {
    return false;
  }
}

/** About this app, for the phone or website it's running on. */
export const ABOUT = aboutApp({
  version: Constants.expoConfig?.version ?? "unknown",
  buildId: BUILD_ID,
  platform: Platform.OS,
  updatesOn: Platform.OS !== "web" && Updates.isEnabled,
  embedded: Platform.OS === "web" || Updates.isEmbeddedLaunch,
  updateDate: Platform.OS === "web" ? null : Updates.createdAt,
});
