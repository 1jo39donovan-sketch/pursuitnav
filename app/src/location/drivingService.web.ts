// Browsers have no foreground service: the web app keeps the screen on instead.
import type { Fix } from "./LocationProvider";

export function onDrivingFix(_fn: (fix: Fix) => void): () => void {
  return () => {};
}

export function useDrivingService(_who: string, _on: boolean) {}

/** On duty (Android only): a browser can't keep running with the screen locked. */
export function useDutyService(_on: boolean) {}
