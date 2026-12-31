// Tells people who use BlueRoute from people who opened it once. The phone
// itself notes when it was first used this week and this month, and says two
// things, once each: "used", and "came back" (used again at least 16 hours
// later, so one long shift isn't two visits). The server only adds them up:
// nothing it's sent links one week or month to the next. A reset install ID
// doesn't start it again, so the same phone isn't counted twice.
import type { SettingsStore } from "./events";

const KEY = "usageRegular";
export const BACK_AFTER_MS = 16 * 3_600_000;
const DAY_MS = 86_400_000;

/** uses 1: used in that week or month. 2: came back in it. */
export interface Regular {
  /** A week by its Monday (yyyy-mm-dd), or a month (yyyy-mm), in UTC like the server's. */
  period: string;
  uses: 1 | 2;
}
interface Mark {
  period: string;
  at: number;
  said: 0 | 1 | 2;
}

function marks(store: SettingsStore): Mark[] {
  try {
    const m: unknown = JSON.parse(store.getSetting(KEY) ?? "[]");
    return Array.isArray(m) ? (m as Mark[]) : [];
  } catch {
    return [];
  }
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const periodsAt = (now: number) => [isoDay(now - ((new Date(now).getUTCDay() + 6) % 7) * DAY_MS), isoDay(now).slice(0, 7)];

/** Notes that it's in use now, and gives what the server hasn't been told yet. */
export function noteInUse(store: SettingsStore, now: number): Regular[] {
  const had = marks(store);
  const kept = periodsAt(now).map((period): Mark => {
    const m = had.find((x) => x.period === period);
    // A clock put back would otherwise hold "came back" off.
    return m ? { ...m, at: Math.min(m.at, now) } : { period, at: now, said: 0 };
  });
  if (JSON.stringify(kept) !== JSON.stringify(had)) store.setSetting(KEY, JSON.stringify(kept));
  return kept.flatMap((m) =>
    ([1, 2] as const).filter((uses) => uses > m.said && (uses === 1 || now - m.at >= BACK_AFTER_MS)).map((uses) => ({ period: m.period, uses })),
  );
}

/** The server has these: not said again. */
export function said(store: SettingsStore, told: Regular[]) {
  const next = marks(store).map((m) => ({ ...m, said: Math.max(m.said, ...told.filter((t) => t.period === m.period).map((t) => t.uses)) }));
  store.setSetting(KEY, JSON.stringify(next));
}

export const clearRegular = (store: SettingsStore) => store.setSetting(KEY, "[]");
