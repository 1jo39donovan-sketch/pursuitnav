// One row per person in the team lists (Locate, Follow in), never yourself,
// and no one who has stopped updating (stress test, 4 Dec: the same phone
// twice after a reload and rejoin, an old entry for this phone with a Locate
// button, and a false "No answer" from a stale row). Pure, so it can be tested.

/** A colleague who hasn't updated in this long is left out (phones share at least every minute while open). */
export const PERSON_STALE_MS = 3 * 60_000;

const norm = (callsign: string) => callsign.trim().replace(/[\s-]+/g, "").toUpperCase();

/**
 * The list as one entry per callsign (the most recent), without this phone
 * (its own entry, or an old one left under its callsign), and without anyone
 * who hasn't updated in PERSON_STALE_MS.
 */
export function onePerPerson<T extends { memberId: string; callsign: string; me: boolean }>(
  list: readonly T[],
  updatedAt: (item: T) => number,
  myCallsign: string,
  now: number,
): T[] {
  const mine = norm(myCallsign);
  const best = new Map<string, T>();
  for (const item of list) {
    if (item.me) continue;
    const cs = norm(item.callsign);
    if (!cs || (mine && cs === mine)) continue;
    if (now - updatedAt(item) > PERSON_STALE_MS) continue;
    const had = best.get(cs);
    if (!had || updatedAt(item) > updatedAt(had)) best.set(cs, item);
  }
  return list.filter((item) => best.get(norm(item.callsign)) === item);
}
