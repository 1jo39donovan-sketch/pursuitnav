// Where team codes are kept: the phone's secure storage (iPhone Keychain,
// Android Keystore), not the app's database. The rules, apart from the phone,
// so they can be tested; secrets.ts connects them to it.
//
// The database only notes that a value is in secure storage. That note goes
// when the app is deleted, but an iPhone keeps Keychain items, so an item with
// no note is from an earlier install: it's emptied, never used.

/** The team's code, the codes it had before, this phone's token in it, an EMER waiting for its position, its permanent team (team/standing.ts), and the code for adding door numbers. */
export type SecretKey = "standingTeam" | "teamCode" | "teamToken" | "teamEarlierCodes" | "teamEmerWaiting" | "doorCode";

interface Settings {
  getSetting(key: string): string | null;
  setSetting(key: string, value: string): void;
}

/** Secure storage. Either call can throw. */
interface Secure {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface Secrets {
  /** "" if there's none. */
  getSecret(key: SecretKey): string;
  /** "" clears it. */
  setSecret(key: SecretKey, value: string): void;
  /** Secure storage refused something this launch, so the crew should be told. */
  storageFailed(): boolean;
}

const noteKey = (key: SecretKey) => `${key}Secure`;

export function createSecrets(settings: Settings, secure: Secure): Secrets {
  /** True once secure storage gives the value back. */
  const keep = (key: SecretKey, value: string): boolean => {
    try {
      secure.setItem(key, value);
      return (secure.getItem(key) ?? "") === value;
    } catch {
      return false;
    }
  };

  // Read from the phone once a launch: the team screen asks on every draw.
  const known = new Map<SecretKey, string>();
  // What it wouldn't take, until it does.
  const unkept = new Set<SecretKey>();

  const setSecret = (key: SecretKey, value: string) => {
    const kept = keep(key, value);
    if (kept || !value) unkept.delete(key);
    else unkept.add(key);
    // Secure storage unavailable: kept until the app closes, never written to
    // the database. The crew joins again with the code next time.
    settings.setSetting(noteKey(key), kept && value ? "1" : "");
    settings.setSetting(key, "");
    known.set(key, value);
  };

  return {
    setSecret,
    storageFailed: () => unkept.size > 0,
    getSecret(key) {
      const had = known.get(key);
      if (had !== undefined) return had;
      // A value in the database is from a version before secure storage. Moved
      // now; if that fails it stays, so an update never loses a crew's team,
      // and the next launch tries again.
      const before = settings.getSetting(key);
      if (before) {
        if (keep(key, before)) setSecret(key, before);
        else {
          known.set(key, before);
          unkept.add(key);
        }
        return before;
      }
      try {
        const value = secure.getItem(key) ?? "";
        const mine = settings.getSetting(noteKey(key)) === "1";
        if (value && !mine) secure.setItem(key, "");
        known.set(key, mine ? value : "");
        return known.get(key)!;
      } catch {
        // Can't be read now; the note stays, so the next launch tries again.
      }
      return "";
    },
  };
}
