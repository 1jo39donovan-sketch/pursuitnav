// Browsers have no secure storage a page can use: kept with the other settings.
import type { Secrets } from "./secretStore";
import { store } from "./store";

export const getSecret: Secrets["getSecret"] = (key) => store.getSetting(key) ?? "";
export const setSecret: Secrets["setSecret"] = (key, value) => store.setSetting(key, value);
export const storageFailed: Secrets["storageFailed"] = () => false;
