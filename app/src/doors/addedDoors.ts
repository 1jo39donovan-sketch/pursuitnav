// The added door numbers on this phone: the confirmed list from the server,
// kept so it's there with no signal, and the ones this phone has added.
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { NoSignalError, serverJson } from "../api/http";
import { API_URL } from "../config";
import { getSecret, setSecret } from "../storage/secrets";
import { store } from "../storage/store";
import { doorFeatures, parseDoors, stillWaiting, type AddedDoor, type MyDoor } from "./doors";

const LIST_KEY = "addedDoors";
const MINE_KEY = "myDoors";
const FRESH_MS = 10 * 60_000;
const MAX_MINE = 200;

interface State {
  added: AddedDoor[];
  mine: MyDoor[];
  /** The server offers it (so an older server shows no button). */
  on: boolean;
}

function kept(key: string): unknown {
  try {
    return JSON.parse(store.getSetting(key) ?? "null");
  } catch {
    return null;
  }
}

let state: State | null = null;
let fetchedAt = -Infinity;
let fetching = false;
const listeners = new Set<() => void>();

function snapshot(): State {
  if (!state) {
    const list = kept(LIST_KEY) as { doors?: unknown } | null;
    state = { added: parseDoors<AddedDoor>(list?.doors), mine: parseDoors(kept(MINE_KEY)), on: !!list };
  }
  return state;
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
function set(next: State) {
  state = next;
  listeners.forEach((l) => l());
}
function setMine(mine: MyDoor[]) {
  store.setSetting(MINE_KEY, JSON.stringify(mine));
  set({ ...snapshot(), mine });
}

/** Gets the latest list, at most every ten minutes unless `now`. With no signal the kept one stays. */
export async function refreshDoors(now = false) {
  if (!API_URL || fetching || (!now && Date.now() - fetchedAt < FRESH_MS)) return;
  fetching = true;
  snapshot();
  try {
    const res = await serverJson<{ doors?: unknown }>(`${API_URL}/v1/doors`, {}, { uncounted: true });
    fetchedAt = Date.now();
    if (!res.ok || !Array.isArray(res.body?.doors)) return;
    const added = parseDoors<AddedDoor>(res.body.doors);
    store.setSetting(LIST_KEY, JSON.stringify({ doors: added }));
    const mine = stillWaiting(snapshot().mine, added);
    store.setSetting(MINE_KEY, JSON.stringify(mine));
    set({ added, mine, on: true });
  } catch {
    // No signal, or no answer: the kept list stays.
  } finally {
    fetching = false;
  }
}

/** The added doors, kept up to date, and what the map draws. */
export function useAddedDoors() {
  const s = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => void refreshDoors(), []);
  const features = useMemo(() => doorFeatures(s.added, s.mine), [s.added, s.mine]);
  return { ...s, features };
}

/** This officer's code for adding numbers; "" before they've typed it. */
export const doorCode = () => getSecret("doorCode");

/** Checks a typed code and keeps it. Null when it's right, or what went wrong. */
export async function saveDoorCode(typed: string): Promise<string | null> {
  try {
    const res = await post("/v1/doors/code", { code: typed.trim() });
    if (res.ok) {
      setSecret("doorCode", typed.trim());
      return null;
    }
    return res.status === 400 ? WRONG_CODE : (res.body?.message ?? "Couldn’t check it. Try again.");
  } catch (err) {
    return failed(err);
  }
}
const WRONG_CODE = "That code isn’t right.";
/** Switched off, or lost with an old server: asked for again. */
const refused = (status: number) => {
  if (status !== 403) return false;
  setSecret("doorCode", "");
  return true;
};

const post = (path: string, body: object) =>
  serverJson<{ state?: string; number?: string; message?: string; streets?: unknown }>(`${API_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const failed = (err: unknown) => (err instanceof NoSignalError ? "No signal. Try again." : "No answer. Try again.");

const alreadyHas = (number: string | undefined) => `This building already has a number: ${number}.`;

/** The streets a building could be on, or why a number can't be added there. */
export async function streetsFor(at: { lat: number; lng: number }): Promise<{ streets: string[]; problem?: string }> {
  try {
    const res = await post("/v1/doors/streets", { lat: at.lat, lng: at.lng });
    const streets = Array.isArray(res.body?.streets) ? res.body.streets.filter((s): s is string => typeof s === "string") : [];
    if (res.ok && streets.length) return { streets };
    if (res.ok) return { streets, problem: "No street found here." };
    return { streets, problem: res.status === 409 ? alreadyHas(res.body?.number) : (res.body?.message ?? "Couldn’t check the map. Try again.") };
  } catch (err) {
    return { streets: [], problem: failed(err) };
  }
}

/** Sends a number for a building; what to tell the officer, and whether it was saved. */
export async function addDoor(at: { lat: number; lng: number }, number: string, road: string): Promise<{ saved: boolean; text: string }> {
  try {
    const res = await post("/v1/doors", { lat: at.lat, lng: at.lng, number, road, code: doorCode() });
    if (refused(res.status)) return { saved: false, text: `${WRONG_CODE} Cancel and type it again.` };
    if (res.ok && res.body?.state === "confirmed") {
      void refreshDoors(true);
      return { saved: true, text: `${number} ${road} is now on everyone’s map.` };
    }
    if (res.ok) {
      // Added again for the same building: the latest is the one meant.
      const others = snapshot().mine.filter((d) => d.lat !== at.lat || d.lng !== at.lng);
      setMine([{ lat: at.lat, lng: at.lng, number }, ...others].slice(0, MAX_MINE));
      return { saved: true, text: "Saved. Everyone sees it once a second person adds the same number." };
    }
    if (res.status === 409) {
      void refreshDoors(true);
      return { saved: false, text: alreadyHas(res.body?.number) };
    }
    return { saved: false, text: res.body?.message ?? "Couldn’t save it. Try again." };
  } catch (err) {
    return { saved: false, text: failed(err) };
  }
}

/** Takes a wrong number off everyone's map. Null when done, or what went wrong. */
export async function reportDoor(id: string): Promise<string | null> {
  try {
    const res = await post("/v1/doors/wrong", { id, code: doorCode() });
    if (refused(res.status)) return WRONG_CODE;
    if (!res.ok) return res.body?.message ?? "Couldn’t remove it. Try again.";
    set({ ...snapshot(), added: snapshot().added.filter((d) => d.id !== id) });
    void refreshDoors(true);
    return null;
  } catch (err) {
    return failed(err);
  }
}
