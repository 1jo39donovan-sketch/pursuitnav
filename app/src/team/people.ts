// One row per person in the team lists (Locate, Follow in), never yourself,
// and no one who has stopped updating (stress test, 4 Dec: the same phone
// twice after a reload and rejoin, an old entry for this phone with a Locate
// button, and a false "No answer" from a stale row). Pure, so it can be tested.

/** A colleague who hasn't updated in this long is left out (phones share at least every minute while open). */
export const PERSON_STALE_MS = 3 * 60_000;

const norm = (callsign: string) => callsign.trim().replace(/[\s-]+/g, "").toUpperCase();

/**
 * Two entries under one callsign that are both still updating within this
 * long are two phones (colleagues sharing a callsign, or several with "No
 * callsign"), and both are shown (finding 31). Phones share at least once a
 * minute while open, so an entry left behind by a phone that rejoined stops
 * updating, and goes after this long.
 */
export const SAME_CALLSIGN_LIVE_MS = 90_000;

/**
 * The list without this phone (its own entry, or an old one left under its
 * callsign) and without anyone who hasn't updated in PERSON_STALE_MS. Under
 * one callsign: the most recent entry, and any other still updating within
 * SAME_CALLSIGN_LIVE_MS (a different phone, not an old entry).
 */
export function onePerPerson<T extends { memberId: string; callsign: string; me: boolean }>(
  list: readonly T[],
  updatedAt: (item: T) => number,
  myCallsign: string,
  now: number,
): T[] {
  const mine = norm(myCallsign);
  const best = new Map<string, T>();
  const kept: T[] = [];
  for (const item of list) {
    if (item.me) continue;
    const cs = norm(item.callsign);
    if (!cs || (mine && cs === mine)) continue;
    if (now - updatedAt(item) > PERSON_STALE_MS) continue;
    kept.push(item);
    const had = best.get(cs);
    if (!had || updatedAt(item) > updatedAt(had)) best.set(cs, item);
  }
  return kept.filter(
    (item) => best.get(norm(item.callsign)) === item || now - updatedAt(item) <= SAME_CALLSIGN_LIVE_MS,
  );
}

/**
 * The same for a permanent team, where each phone has one entry for good: one
 * row a person, also when they share a callsign (or this phone's).
 */
export const everyPerson = <T extends { me: boolean }>(list: readonly T[], updatedAt: (item: T) => number, now: number): T[] =>
  list.filter((item) => !item.me && now - updatedAt(item) <= PERSON_STALE_MS);

/** A colleague's position this old or older says how old on the map (finding 31). */
export const OLD_POSITION_MS = 2 * 60_000;
/** "", or "· 5 min ago" for a position over OLD_POSITION_MS old. */
export function ageText(ageMs: number): string {
  return ageMs < OLD_POSITION_MS ? "" : `· ${Math.floor(ageMs / 60_000)} min ago`;
}
