// The door numbers this phone's permanent team has added: loaded when the
// team is (useStanding.ts), and kept on the phone so they're there with no signal.
import { getRandomBytes } from "expo-crypto";
import { useMemo, useSyncExternalStore } from "react";

import { NoSignalError, serverJson } from "../api/http";
import { deleteDoor, loadDoors, postDoor, StandingChangedError, type StandingAnswer } from "../api/standing";
import { TeamError } from "../api/teams";
import { API_URL } from "../config";
import { distanceM } from "../geo";
import { store } from "../storage/store";
import { randomHex, teamKeys } from "../team/crypto";
import type { SavedStanding } from "../team/standing";
import { doorFeatures, parseDoors, type AddedDoor } from "./doors";
import { newMapKey, openDoors, openMapKey, sealDoor, sealMapKey } from "./teamDoors";
import { noteFeature } from "../usage/usage";

const KEPT_KEY = "teamDoors";
const CHECKED_KEY = "teamDoorsChecked";
/** A different number this close (m) is the same building's. */
const SAME_SPOT_M = 3;
/** Each number is checked against the map this often, a few at a time. */
const CHECK_DAYS = 30;
const CHECK_AT_ONCE = 3;

const random = (n: number) => getRandomBytes(n);

interface State {
  added: AddedDoor[];
  /** In a permanent team, on a server that keeps them. */
  on: boolean;
}
interface Member {
  saved: SavedStanding;
  code: string;
  /** The map key, sealed; null before the team's first number. */
  key: string | null;
  /** Loads the team again, and with it the numbers. */
  reload: () => Promise<unknown>;
}

function kept<T>(key: string): T | null {
  try {
    return JSON.parse(store.getSetting(key) || "null") as T | null;
  } catch {
    return null;
  }
}

let state: State | null = null;
let rev = -1;
let member: Member | null = null;
const listeners = new Set<() => void>();

function snapshot(): State {
  if (!state) {
    const last = kept<{ doors?: unknown }>(KEPT_KEY);
    state = { added: parseDoors(last?.doors), on: !!last };
  }
  return state;
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
function set(next: State) {
  state = next;
  store.setSetting(KEPT_KEY, next.on ? JSON.stringify({ doors: next.added }) : "");
  listeners.forEach((l) => l());
}

/** The team has loaded: its numbers too, if they've changed. */
export async function teamDoorsLoaded(
  saved: SavedStanding,
  code: string,
  doors: Extract<StandingAnswer, { waiting: false }>["doors"],
  reload: () => Promise<unknown>,
) {
  if (!doors) {
    // An older server, or one without them.
    if (snapshot().on) set({ added: [], on: false });
    member = null;
    return;
  }
  const changedTeam = member?.saved.id !== saved.id;
  member = { saved, code, key: doors.key, reload };
  if (!snapshot().on) set({ added: [], on: true });
  if (!changedTeam && doors.rev === rev) return;
  const mapKey = doors.key && openMapKey(code, doors.key);
  if (!mapKey) {
    rev = doors.rev;
    return set({ added: [], on: true });
  }
  try {
    const answer = await loadDoors(saved.id, saved);
    // Left, or joined another, while it was on its way.
    if (member?.saved.id !== saved.id) return;
    rev = answer.rev;
    set({ added: openDoors(mapKey, answer.doors), on: true });
    void checkSome();
  } catch {
    // No signal: the kept ones stay, and the next load tries again.
  }
}

/** This phone is no longer in the team: its numbers go too. */
export function forgetTeamDoors() {
  member = null;
  rev = -1;
  store.setSetting(CHECKED_KEY, "");
  set({ added: [], on: false });
}

/** The team's door numbers, and what the map draws. */
export function useAddedDoors() {
  const s = useSyncExternalStore(subscribe, snapshot, snapshot);
  const features = useMemo(() => doorFeatures(s.added), [s.added]);
  return { ...s, features };
}

const alreadyHas = (number: string | undefined) => `This building already has a number: ${number}.`;

async function mapAt(at: { lat: number; lng: number }) {
  return serverJson<{ number?: string; message?: string; streets?: unknown }>(`${API_URL}/v1/doors/streets`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lat: at.lat, lng: at.lng }),
  });
}

/** The streets a building could be on, or why a number can't be added there (`again`: worth another try). The map's own number always stands. */
export async function streetsFor(at: { lat: number; lng: number }): Promise<{ streets: string[]; problem?: string; again?: boolean }> {
  try {
    const res = await mapAt(at);
    const streets = Array.isArray(res.body?.streets) ? res.body.streets.filter((s): s is string => typeof s === "string") : [];
    if (res.ok && streets.length) return { streets };
    if (res.ok) return { streets, problem: "No street found here." };
    if (res.status === 409) return { streets, problem: alreadyHas(res.body?.number) };
    return { streets, problem: res.body?.message ?? "Couldn’t check the map.", again: res.status === 429 || res.status >= 500 };
  } catch (err) {
    return { streets: [], problem: err instanceof NoSignalError ? "No signal: couldn’t check the map." : "No answer: couldn’t check the map.", again: true };
  }
}

/** Again after no answer (safe: the server does each once), or once the team has loaded again if it had changed. */
async function twice(run: (m: Member) => Promise<unknown>) {
  if (!member) throw new TeamError("You're not in a permanent team.");
  try {
    await run(member);
  } catch (err) {
    if (!(err instanceof StandingChangedError) && !(err instanceof TeamError && err.unsure)) throw err;
    await member?.reload();
    if (!member) throw err;
    await run(member);
  }
}
const why = (err: unknown) => (err instanceof TeamError ? err.message : "Couldn’t save it. Try again.");

/** Adds a number for the team; what to tell the officer, and whether it was saved. */
export async function addDoor(at: { lat: number; lng: number }, number: string, road: string): Promise<{ saved: boolean; text: string }> {
  const door = { lat: at.lat, lng: at.lng, number, road };
  const id = randomHex(random, 16);
  try {
    // Someone else may have just added it.
    await member?.reload();
    const there = snapshot().added.find((d) => distanceM(d, at) <= SAME_SPOT_M);
    if (there) return { saved: false, text: alreadyHas(there.number) };
    await twice(async (m) => {
      const had = m.key && openMapKey(m.code, m.key);
      if (m.key && !had) throw new TeamError("Couldn’t open the team’s numbers. Try again.");
      const mapKey = had || newMapKey(random);
      await postDoor(m.saved.id, m.saved, { id, blob: sealDoor(mapKey, { ...door, id }, random), ...(had ? {} : { first: { teamId: teamKeys(m.code).teamId, key: sealMapKey(m.code, mapKey, random) } }) });
    });
    set({ ...snapshot(), added: [...snapshot().added.filter((d) => d.id !== id), { id, ...door }] });
    void member?.reload();
    noteFeature("addDoor");
    return { saved: true, text: "Saved. Your team can see it." };
  } catch (err) {
    return { saved: false, text: why(err) };
  }
}

/** Takes a wrong number off the team's map. Null when done, or what went wrong. */
export async function removeDoor(id: string): Promise<string | null> {
  try {
    await twice((m) => deleteDoor(m.saved.id, m.saved, id));
    set({ ...snapshot(), added: snapshot().added.filter((d) => d.id !== id) });
    void member?.reload();
    return null;
  } catch (err) {
    return why(err);
  }
}

/** The map may have got its own number since, and then ours goes. */
async function checkSome() {
  const today = Math.floor(Date.now() / 86_400_000);
  const checked = kept<Record<string, number>>(CHECKED_KEY) ?? {};
  const { added } = snapshot();
  const due = added.filter((d) => today - (checked[d.id] ?? -Infinity) >= CHECK_DAYS).slice(0, CHECK_AT_ONCE);
  if (!due.length) return;
  for (const d of due) {
    const res = await mapAt(d).catch(() => null);
    if (!res) return; // No signal: next time.
    if (res.status === 409) await removeDoor(d.id);
    else if (res.ok) checked[d.id] = today;
  }
  const still = new Set(snapshot().added.map((d) => d.id));
  store.setSetting(CHECKED_KEY, JSON.stringify(Object.fromEntries(Object.entries(checked).filter(([id]) => still.has(id)))));
}
