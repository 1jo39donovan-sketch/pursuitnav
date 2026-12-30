// Team codes in the phone's secure storage (secretStore.ts has the rules).
import * as SecureStore from "expo-secure-store";

import { createSecrets } from "./secretStore";
import { store } from "./store";

// Readable with the screen locked (a team carries on then), and never copied
// to another phone or restored from a backup.
const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

export const { getSecret, setSecret, storageFailed } = createSecrets(store, {
  getItem: (key) => SecureStore.getItem(key, options),
  setItem: (key, value) => SecureStore.setItem(key, value, options),
});
