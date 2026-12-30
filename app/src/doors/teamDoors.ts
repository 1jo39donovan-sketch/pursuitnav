// A permanent team's door numbers, sealed so that only its members can read
// them. They have a key of their own (the map key), which the server holds
// sealed with the team's: when someone's removed and the team gets a new key,
// only the map key is sealed again, not every number.
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

import { open, seal, teamKeys, type RandomBytes } from "../team/crypto";
import { doorNumber, type AddedDoor } from "./doors";

export const newMapKey = (random: RandomBytes): string => bytesToHex(random(32));

export const sealMapKey = (code: string, mapKey: string, random: RandomBytes) =>
  seal(teamKeys(code).key, { v: 1, map: mapKey }, random);

/** The map key, or null if this team key doesn't open it. */
export function openMapKey(code: string, sealed: string): string | null {
  const map = (open(teamKeys(code).key, sealed) as { map?: unknown } | null)?.map;
  return typeof map === "string" && /^[0-9a-f]{64}$/.test(map) ? map : null;
}

/** For a new team key. "" if it can't be opened: then nobody can read the numbers, and the server drops them. */
export function resealMapKey(from: string, to: string, sealed: string, random: RandomBytes): string {
  const mapKey = openMapKey(from, sealed);
  return mapKey ? sealMapKey(to, mapKey, random) : "";
}

/** Its ID is sealed in with it, so a number can't be passed off as another one. */
export const sealDoor = (mapKey: string, { id, lat, lng, number, road }: AddedDoor, random: RandomBytes) =>
  seal(hexToBytes(mapKey), { v: 1, id, lat, lng, number, road }, random);

/** The team's numbers. Any that can't be read, or aren't a door number, are left out. */
export function openDoors(mapKey: string, sealed: { id: string; blob: string }[]): AddedDoor[] {
  const key = hexToBytes(mapKey);
  return sealed.flatMap(({ id, blob }) => {
    const d = open(key, blob) as Partial<AddedDoor> | null;
    if (!d || d.id !== id || !Number.isFinite(d.lat) || !Number.isFinite(d.lng) || typeof d.road !== "string") return [];
    const number = typeof d.number === "string" ? doorNumber(d.number) : null;
    return number ? [{ id, lat: d.lat!, lng: d.lng!, number, road: d.road.slice(0, 120) }] : [];
  });
}
