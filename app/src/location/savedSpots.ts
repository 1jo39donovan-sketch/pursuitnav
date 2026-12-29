// Saved spots: "Save this spot" on Where am I keeps where the officer was,
// and when, so it can go in their notes later (an arrest, say). The last
// five, newest first, on this phone only: never sent anywhere unless the
// officer shares one.
import { distanceM } from "../geo";
import type { Store } from "../storage/types";
import type { WhereDetails } from "./whereDetails";

export const SAVED_SPOTS_MAX = 5;
const KEY = "savedSpots";

export interface SavedSpot extends WhereDetails {
  /** When Save was pressed (`at` is the GPS fix's own time). */
  savedAt: number;
  /** Saved while the address was still being looked up: filled in when it arrives. */
  addressPending?: boolean;
}

/** An address answer this close to a spot is that spot's address. */
export const SETTLE_WITHIN_M = 25;

/**
 * Fills in the address of spots saved while it was still being looked up
 * (PM desk test, 28 Nov: a spot saved a moment too soon kept "Address —").
 * `looked`: where the lookup was made and what it found; null address when
 * the server had no answer. An answer for somewhere else settles the spot
 * without changing it, so it never waits for ever.
 */
export function settleAddresses(
  list: readonly SavedSpot[],
  looked: { lat: number; lng: number; address: string | null; postcode: string | null },
): SavedSpot[] {
  let changed = false;
  const next = list.map((s) => {
    if (!s.addressPending) return s;
    changed = true;
    const [lat, lng] = s.latLng.split(",").map(Number);
    const near =
      Number.isFinite(lat) && Number.isFinite(lng) && distanceM({ lat: lat!, lng: lng! }, looked) <= SETTLE_WITHIN_M;
    const { addressPending: _, ...rest } = s;
    if (!near || !looked.address) return rest;
    return {
      ...rest,
      address: looked.address,
      ...(looked.postcode ? { postcode: looked.postcode, postcodeNote: null } : {}),
    };
  });
  return changed ? next : (list as SavedSpot[]);
}

/** The list with this spot added at the front, keeping the newest five. */
/**
 * The list's heading, plain about the limit (PM desk check, 30 Nov: "2 of 5"
 * read like a count, not a maximum). Saving more than the limit drops the oldest.
 */
export function savedSpotsHeading(count: number): string {
  const spots = `${count} saved spot${count === 1 ? "" : "s"}`;
  return count >= SAVED_SPOTS_MAX
    ? `${spots}, newest first (the most kept: saving another removes the oldest)`
    : `${spots}, newest first (up to ${SAVED_SPOTS_MAX} kept)`;
}

export function addSpot(list: readonly SavedSpot[], spot: SavedSpot): SavedSpot[] {
  return [spot, ...list].slice(0, SAVED_SPOTS_MAX);
}

export function loadSpots(store: Pick<Store, "getSetting">): SavedSpot[] {
  try {
    const raw = JSON.parse(store.getSetting(KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (s): s is SavedSpot =>
          !!s &&
          typeof s === "object" &&
          typeof s.savedAt === "number" &&
          typeof s.latLng === "string" &&
          typeof s.at === "number",
      )
      .slice(0, SAVED_SPOTS_MAX);
  } catch {
    return [];
  }
}

export function saveSpots(store: Pick<Store, "setSetting">, list: readonly SavedSpot[]): void {
  try {
    store.setSetting(KEY, JSON.stringify(list.slice(0, SAVED_SPOTS_MAX)));
  } catch {
    // Storage blocked: kept for this visit only.
  }
}

const when = (ms: number) =>
  new Date(ms).toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

/** "Thu 26 Nov, 14:05:12": when it was saved, for the list and for notes. */
export function savedWhen(spot: SavedSpot): string {
  return when(spot.savedAt);
}

/** The spot as text, with the date, to paste into notes or a message. */
export function spotText(spot: SavedSpot): string {
  return [
    `Saved location (BlueRoute), ${when(spot.savedAt)}`,
    [spot.address, spot.postcode, spot.borough].filter(Boolean).join(", ") || null,
    spot.grid ? `OS grid ${spot.grid}` : null,
    `${spot.latLng} (±${spot.accuracyM ?? "?"} m, GPS at ${new Date(spot.at).toLocaleTimeString("en-GB")})`,
    `https://maps.google.com/?q=${spot.latLng.replace(" ", "")}`,
  ]
    .filter(Boolean)
    .join("\n");
}
