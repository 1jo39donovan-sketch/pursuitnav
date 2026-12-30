import { useEffect, useRef } from "react";
import { Alert, AppState, Platform } from "react-native";

import { setPush, type TeamMe } from "../api/teams";
import type { TeamNotice } from "./teamNotices";
import { keepPushOn, nextAt, pushToken, turnPushOff, type PushDeps } from "./pushAlerts";

/** Loaded on iPhone only: it isn't in the Android build, and the web has no use for it. */
function notifications() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("expo-notifications") as typeof import("expo-notifications");
}

const deps: PushDeps = {
  permission: async () => {
    const p = await notifications().getPermissionsAsync();
    return { granted: p.granted, canAsk: p.canAskAgain };
  },
  explain: (reason) =>
    new Promise<void>((done) => Alert.alert("Team alerts", reason, [{ text: "Continue", onPress: () => done() }])),
  request: async () =>
    (await notifications().requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } })).granted,
  token: async () => String((await notifications().getDevicePushTokenAsync()).data),
};

if (Platform.OS === "ios") {
  // With BlueRoute on screen the app sounds and shows the EMER itself.
  notifications().setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

/** Shows a notification made on this phone (teamNotices.ts). iPhone only; without permission iOS shows nothing. */
export function showNotice(n: TeamNotice) {
  if (Platform.OS !== "ios") return;
  void notifications()
    .scheduleNotificationAsync({
      identifier: n.id,
      content: { title: n.title, body: n.body, sound: n.sound, interruptionLevel: n.urgent ? "timeSensitive" : "active" },
      trigger: null,
    })
    .catch(() => {});
}

/** Whether iOS lets BlueRoute show notifications. True if it hasn't been asked yet: signing on asks. */
export async function notificationsAllowed(): Promise<boolean> {
  if (Platform.OS !== "ios") return true;
  const p = await deps.permission().catch(() => ({ granted: true, canAsk: true }));
  return p.granted || p.canAsk;
}

/**
 * Push alerts while signed on in a team (iPhone); off on signing off. Leaving
 * the team, or its end, deletes the token on the server with everything else.
 * `alerted`: one arrived with the app running, so the team is loaded at once.
 */
export function usePushAlerts(teamId: string | null, me: () => TeamMe, on: boolean, alerted: () => void) {
  const latest = useRef({ me, alerted });
  useEffect(() => {
    latest.current = { me, alerted };
  });
  useEffect(() => {
    if (Platform.OS !== "ios" || !teamId) return;
    const who = { ...latest.current.me() };
    // Told each time a team is opened signed off, as last time it may not have
    // got through. Not sent when the team's code changes while signed on: the
    // server moves the alerts to the new code.
    if (!on) {
      const at = nextAt();
      return turnPushOff(() => setPush(teamId, who, null, at));
    }
    const stop = keepPushOn(
      () => pushToken(deps),
      (token) => setPush(teamId, who, token, nextAt()),
    );
    const got = notifications().addNotificationReceivedListener(() => latest.current.alerted());
    // Seen now: old alerts don't stay on the lock screen.
    const seen = () => void notifications().dismissAllNotificationsAsync().catch(() => {});
    if (AppState.currentState === "active") seen();
    const appState = AppState.addEventListener("change", (s) => {
      if (s === "active") seen();
    });
    return () => {
      stop();
      got.remove();
      appState.remove();
    };
  }, [teamId, on]);
}
