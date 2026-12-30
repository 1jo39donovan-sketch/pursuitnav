// Android's own tick for when the screen is locked (modules/heartbeat):
// JavaScript's timers are off then, and with no GPS no position stands in for
// them. Null on iPhone, the web and in tests, where timers carry on.
import { Platform } from "react-native";

export interface Heartbeat {
  start(everyMs: number): void;
  stop(): void;
  stayAwake(ms: number): void;
  addListener(event: "beat", fn: () => void): { remove: () => void };
}

export function heartbeat(): Heartbeat | null {
  if (Platform.OS !== "android") return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { requireOptionalNativeModule } = require("expo") as typeof import("expo");
  return requireOptionalNativeModule<Heartbeat>("Heartbeat");
}
