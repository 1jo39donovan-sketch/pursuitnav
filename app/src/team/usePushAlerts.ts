import { useEffect, useRef } from "react";
import { Alert, AppState, Platform } from "react-native";

import { setPush, type TeamMe } from "../api/teams";
import { keepPushOn, pushToken, type PushDeps } from "./pushAlerts";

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
    if (Platform.OS !== "ios" || !teamId || !on) return;
    const who = latest.current.me();
    const stop = keepPushOn(
      () => pushToken(deps),
      (token) => setPush(teamId, who, token),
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
      void setPush(teamId, who, null).catch(() => {});
    };
  }, [teamId, on]);
}
