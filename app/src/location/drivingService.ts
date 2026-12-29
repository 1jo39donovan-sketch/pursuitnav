// Android stops an app's GPS and voice soon after the screen locks or the
// operator switches app, unless it runs a foreground service: the "BlueRoute:
// directions on" or "BlueRoute: on duty" notification. It runs only while
// directions are on, a pursuit has been started (Start pursuit), or the crew
// is signed on in a team (on duty), never just because a screen is open;
// needs no "all the time" location permission (the crew starts it with the
// app open), and ends with the app.
// iOS keeps going with the screen on (keep-awake); nothing to do there.
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";

import { colors } from "../theme";
import { drivingHolds, DUTY } from "./drivingHold";
import { positionArrived, setTimersStopped } from "./fixClock";
import { askNotifications } from "./notifyPermission";
import type { Fix } from "./LocationProvider";
import { toFix } from "./locationSource";

const TASK = "blueroute-driving";
const listeners = new Set<(fix: Fix) => void>();

if (Platform.OS === "android") {
  TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(TASK, async ({ data, error }) => {
    if (error || !data?.locations) return;
    try {
      for (const loc of data.locations) for (const fn of listeners) fn(toFix(loc));
    } finally {
      // Waits that are due (a clip's time limit, a request's timeout) end now,
      // whatever happened to the position itself.
      positionArrived();
    }
  });
  // Android's timers stop whenever the app isn't on screen.
  setTimersStopped(AppState.currentState === "background");
  AppState.addEventListener("change", (next) => setTimersStopped(next === "background"));
}

/** What the screen-off notice says, and how often GPS is read, for each mode. */
export const SERVICE_MODES = {
  drive: {
    title: "BlueRoute: directions on",
    body: "Keeps directions and voice going with the screen off. Ends when you finish.",
    accuracy: Location.Accuracy.BestForNavigation,
    timeInterval: 1000,
  },
  duty: {
    title: "BlueRoute: on duty",
    body: "Team alerts, Locate and your position carry on with the screen locked. Ends when you sign off or leave the team.",
    accuracy: Location.Accuracy.High,
    timeInterval: 5000,
  },
} as const;

const holds = drivingHolds({
  async start(mode) {
    // Android 13+: so the notice can show (asked once, with a reason).
    await askNotifications();
    const m = SERVICE_MODES[mode];
    await Location.startLocationUpdatesAsync(TASK, {
      accuracy: m.accuracy,
      timeInterval: m.timeInterval,
      distanceInterval: 0,
      foregroundService: {
        notificationTitle: m.title,
        notificationBody: m.body,
        notificationColor: colors.amber,
        killServiceOnDestroy: true,
      },
    });
  },
  async stop() {
    if (await Location.hasStartedLocationUpdatesAsync(TASK)) await Location.stopLocationUpdatesAsync(TASK);
  },
});

// Android also restores a registered task when the phone restarts
// (expo-task-manager, with RECEIVE_BOOT_COMPLETED): one left from before is
// stopped as soon as BlueRoute opens.
if (Platform.OS === "android") void holds.clearLeftover();

/** Positions from the service, for when the app's own watch is held back in the background. */
export function onDrivingFix(fn: (fix: Fix) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Keeps GPS and voice going with the screen off while `on` (Android). */
export function useDrivingService(who: string, on: boolean) {
  useEffect(() => {
    if (Platform.OS !== "android" || !on) return;
    holds.hold(who);
    return () => {
      holds.release(who);
    };
  }, [who, on]);
}

/**
 * On duty in a team (Android): keeps the app running with the screen locked,
 * with the "BlueRoute: on duty" notice, so the team is still checked, an EMER
 * still sounds, Locate is still answered and the position is still shared.
 */
export function useDutyService(on: boolean) {
  useDrivingService(DUTY, on);
}
