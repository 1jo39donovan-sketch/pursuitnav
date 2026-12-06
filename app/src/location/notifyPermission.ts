// Android 13 and later hide an app's notifications until the user allows
// them, so without asking, the "directions on" or "on duty" notice never
// shows (the service still runs). Asked once, after a one-line reason, when
// directions, a pursuit or duty first carry on with the screen off. Never on
// iOS, the web, or Android 12 and earlier, which don't ask.
import { Alert, PermissionsAndroid, Platform } from "react-native";

/** Android 13 is API level 33. */
export const NOTIFY_ASK_FROM_API = 33;

export const NOTIFY_REASON =
  "Allow notifications so BlueRoute can show that it’s running while directions or team alerts carry on with the screen off.";

export interface NotifyDeps {
  os: string;
  api: number;
  granted: () => Promise<boolean>;
  /** Shows the reason; resolves when the crew has read it. */
  explain: (reason: string) => Promise<void>;
  /** The system's own question; true if allowed. */
  request: () => Promise<boolean>;
}

let askedThisLaunch = false;

/** For tests. */
export function resetNotifyAsked() {
  askedThisLaunch = false;
}

export type NotifyResult = "not-needed" | "granted" | "asked-before" | "allowed" | "refused";

/** Asks for notifications if this phone needs it and hasn't been asked this launch. Never throws. */
export async function askNotifications(deps: NotifyDeps = realDeps()): Promise<NotifyResult> {
  try {
    if (deps.os !== "android" || deps.api < NOTIFY_ASK_FROM_API) return "not-needed";
    if (await deps.granted()) return "granted";
    if (askedThisLaunch) return "asked-before";
    askedThisLaunch = true;
    await deps.explain(NOTIFY_REASON);
    return (await deps.request()) ? "allowed" : "refused";
  } catch {
    return "refused";
  }
}

function realDeps(): NotifyDeps {
  const permission = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
  return {
    os: Platform.OS,
    api: typeof Platform.Version === "number" ? Platform.Version : Number(Platform.Version) || 0,
    granted: () => PermissionsAndroid.check(permission),
    explain: (reason) =>
      new Promise<void>((resolve) =>
        Alert.alert("BlueRoute notice", reason, [{ text: "Continue", onPress: () => resolve() }], {
          cancelable: true,
          onDismiss: () => resolve(),
        }),
      ),
    request: async () => (await PermissionsAndroid.request(permission)) === PermissionsAndroid.RESULTS.GRANTED,
  };
}
