// Android stops an app's GPS and voice soon after the screen locks or the
// operator switches app, unless it runs a foreground service: the "BlueRoute:
// directions on" or "BlueRoute: on duty" notification. It runs only while
// directions are on, a pursuit has been started (Start pursuit), or the crew
// is signed on in a team (on duty), never just because a screen is open;
// needs no "all the time" location permission (the crew starts it with the
// app open), and ends with the app.
// iPhone is the same but for the notification: iOS shows its own sign that
// BlueRoute is using location, and suspends the app within seconds of locking
// without this. "While using the app" permission is enough, as it's started
// with the app open. The web has none of it.
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";

import { colors } from "../theme";
import { drivingHolds, DUTY } from "./drivingHold";
import { awaiting, BEAT_MS, later, positionArrived, setHoldAwake, setTimersStopped } from "./fixClock";
import { heartbeat } from "./heartbeat";
import { askNotifications } from "./notifyPermission";
import type { Fix } from "./LocationProvider";
import { toFix } from "./locationSource";

const TASK = "blueroute-driving";
const listeners = new Set<(fix: Fix) => void>();

const onPhone = Platform.OS === "android" || Platform.OS === "ios";

if (onPhone) {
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
}
if (Platform.OS === "android") {
  // Android's timers stop whenever the app isn't on screen. (An iPhone's carry on while the service runs.)
  const beat = heartbeat();
  beat?.addListener("beat", () => {
    positionArrived();
    // The service has ended (signed off, say) and nothing's waiting.
    if (!holds.running && !awaiting()) beat.stop();
  });
  setHoldAwake((ms) => beat?.stayAwake(ms));
  const offScreen = (off: boolean) => {
    setTimersStopped(off);
    if (off) beat?.start(BEAT_MS);
    else beat?.stop();
  };
  offScreen(AppState.currentState === "background");
  AppState.addEventListener("change", (next) => offScreen(next === "background"));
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

/** The service couldn't start or stop: tried again this often while BlueRoute is on screen. */
const SERVICE_RETRY_MS = 15_000;
let cancelRetry = () => {};

const holds = drivingHolds({
  failed() {
    cancelRetry();
    cancelRetry = later(() => {
      if (AppState.currentState === "active") void holds.check();
    }, SERVICE_RETRY_MS);
  },
  changesInPlace: Platform.OS === "ios",
  async start(mode) {
    // Android 13+: so the notice can show (asked once, with a reason).
    await askNotifications();
    const m = SERVICE_MODES[mode];
    await Location.startLocationUpdatesAsync(TASK, {
      accuracy: m.accuracy,
      timeInterval: m.timeInterval,
      distanceInterval: 0,
      // iPhone. Never paused when parked up, or iOS would suspend the app; the
      // positions are handed over every `timeInterval` with the screen locked.
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      deferredUpdatesInterval: m.timeInterval,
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
// (expo-task-manager, with RECEIVE_BOOT_COMPLETED), and an iPhone when the app
// opens: one left from before is stopped as soon as BlueRoute opens.
if (onPhone) void holds.clearLeftover();

// One that couldn't start or stop (location was off, say) is put right when BlueRoute is opened.
if (onPhone)
  AppState.addEventListener("change", (next) => {
    if (next === "active") void holds.check();
  });

/** Positions from the service, for when the app's own watch is held back in the background. */
export function onDrivingFix(fn: (fix: Fix) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Keeps GPS and voice going with the screen off while `on`. */
export function useDrivingService(who: string, on: boolean) {
  useEffect(() => {
    if (!onPhone || !on) return;
    holds.hold(who);
    return () => {
      holds.release(who);
    };
  }, [who, on]);
}

/**
 * On duty in a team: keeps the app running with the screen locked (Android:
 * with the "BlueRoute: on duty" notice), so the team is still checked, an EMER
 * still sounds, Locate is still answered and the position is still shared.
 */
export function useDutyService(on: boolean) {
  useDrivingService(DUTY, on);
}
