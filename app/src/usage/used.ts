// What gets used and what doesn't: features by name, the search areas picked,
// the map settings that are on, and which borough a route went to. Never
// anything finer than a borough. The server lists the names it takes, and how
// it keeps one phone's apart from each other (server/src/usage.ts).
import type { SettingsStore } from "./events";

export type Feature =
  | "driveStandard"
  | "driveBlueLight"
  | "driveFollow"
  | "openExternal"
  | "findAddress"
  | "findRoad"
  | "findPlace"
  | "pasteJob"
  | "nearest"
  | "favourite"
  | "recent"
  | "mapTap"
  | "mapHold"
  | "whereAmI"
  | "saveFavourite"
  | "addPlace"
  | "addDoor"
  | "blockNote"
  | "teamStart"
  | "teamJoin"
  | "permanentStart"
  | "permanentJoin"
  | "offlineMap";
export type UsedKind = "feature" | "route" | "filter" | "setting";
export type Used = Partial<Record<UsedKind, Record<string, number>>>;

const KEY = "usageUsed";

export function pendingUsed(store: SettingsStore): Used {
  try {
    const u = JSON.parse(store.getSetting(KEY) ?? "{}") as Used;
    return u && typeof u === "object" ? u : {};
  } catch {
    return {};
  }
}

/** Counts one use, kept until it can be sent. */
export function countUsed(store: SettingsStore, kind: UsedKind, name: string) {
  const u = pendingUsed(store);
  const names = (u[kind] ??= {});
  names[name] = Math.min((names[name] ?? 0) + 1, 1000);
  store.setSetting(KEY, JSON.stringify(u));
}

/** Takes off what was sent; anything counted meanwhile stays for next time. */
export function sentUsed(store: SettingsStore, report: Used) {
  const u = pendingUsed(store);
  for (const [kind, names] of Object.entries(report) as [UsedKind, Record<string, number>][]) {
    const now = u[kind];
    if (!now) continue;
    for (const [name, n] of Object.entries(names)) {
      const left = (now[name] ?? 0) - n;
      if (left > 0) now[name] = left;
      else delete now[name];
    }
    if (!Object.keys(now).length) delete u[kind];
  }
  store.setSetting(KEY, JSON.stringify(u));
}

export const clearUsed = (store: SettingsStore) => store.setSetting(KEY, "{}");

/** Settings counted when on, and what each is before anyone changes it (SessionProvider). */
const ON_OFF: Record<string, "1" | "0"> = {
  policeOnMap: "1",
  transport: "1",
  blockNamesOnMap: "1",
  services: "1",
  policeRoutes: "1",
  voice: "1",
  largeText: "0",
  showPursuit: "1",
};

/** The search areas picked and the settings that are on, as they are now. */
export function setup(store: SettingsStore): { filter: string[]; setting: string[] } {
  let filter: string[] = [];
  try {
    const saved: unknown = JSON.parse(store.getSetting("boroughs") ?? "[]");
    if (Array.isArray(saved)) filter = saved.filter((b): b is string => typeof b === "string");
  } catch {
    // Not saved properly: none picked.
  }
  const setting = Object.keys(ON_OFF).filter((k) => (store.getSetting(k) ?? ON_OFF[k]) === "1");
  if (store.getSetting("mapLook") === "satellite") setting.push("satellite");
  return { filter, setting };
}
