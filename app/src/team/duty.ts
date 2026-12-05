// Signed on or off when the app opens (UX29, Josh 5 Dec 2026): a new install
// starts signed off, so nothing is shared until the officer signs on. After
// that the app remembers the officer's own choice. Phones set up before this
// (set-up already finished, nothing stored) stay signed on, as they were.

/** The stored "signedOff" setting: "1" signed off, "0" signed on. Earlier builds stored "" for signed on. */
export function startsSignedOff(stored: string | null, setupDone: string | null): boolean {
  if (stored === "1") return true;
  if (stored != null) return false;
  return setupDone == null;
}

/** What to store for signed on or off: never "", so a new install can be told apart. */
export function signedOffValue(off: boolean): string {
  return off ? "1" : "0";
}
