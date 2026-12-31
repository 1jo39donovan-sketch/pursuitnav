// The code of the last error screen, kept on the phone so a problem report
// can name it. Nothing here may throw: it runs when the app has just failed.
import { store } from "../storage/store";
import { noteEvent } from "../usage/usage";
import { recentError } from "./problems";

const KEY = "lastError";

export function noteScreenError(code: string) {
  try {
    store.setSetting(KEY, JSON.stringify({ code, at: Date.now() }));
    noteEvent("screenError");
  } catch {
    // The storage itself may be what failed.
  }
}

export const lastErrorCode = (): string | null => recentError(store.getSetting(KEY), Date.now());
