// Usage counting on the phone. What leaves it, with each request to the Blue
// Route server: a random install ID (made here on first launch; reset it on
// Session) and the app version. Plus, now and then, how many times each thing
// in UsageEvent happened, what was used (used.ts), and whether it's an iPhone, Android or the website. While the app is on screen it also checks in
// every 2 minutes with the same ID and version (checkIn.ts). No positions, addresses, search text or
// callsigns: the README and the Session screen say exactly what's counted.
//
// Plain logic over a small settings store, so it can be tested off the phone.

// plan: a route asked for before the tap and then used (the server didn't count it when asked).
// emerIn…: a colleague's EMER reached this phone, by how long after it was sent.
export type UsageEvent =
  | "navigation"
  | "pursuit"
  | "timeout"
  | "plan"
  | "open"
  | "screenError"
  | "message"
  | "locate"
  | "areaSearch"
  | "emerSent"
  | "emerUnsent"
  | "emerIn10s"
  | "emerIn30s"
  | "emerIn60s"
  | "emerLater";
export type Pending = Partial<Record<UsageEvent, number>>;

export interface SettingsStore {
  getSetting(key: string): string | null;
  setSetting(key: string, value: string): void;
}

const ID_KEY = "installId";
export const PENDING_KEY = "usagePending";
/** The same counts again, only while the crew shares theirs as evidence: nothing from before they agreed is in it. */
export const EVIDENCE_KEY = "usageEvidence";
export const EVIDENCE_ON_KEY = "usageEvidenceOn";

/** The install ID, made on first use: 32 hex characters, from 16 random bytes. */
export function installId(store: SettingsStore, randomHex: () => string): string {
  const saved = store.getSetting(ID_KEY);
  if (saved && /^[0-9a-f]{32}$/.test(saved)) return saved;
  const id = randomHex();
  store.setSetting(ID_KEY, id);
  return id;
}

/** A new install ID: counted from now on as a different install. */
export function resetInstallId(store: SettingsStore, randomHex: () => string): string {
  const id = randomHex();
  store.setSetting(ID_KEY, id);
  return id;
}

export function pending(store: SettingsStore, key = PENDING_KEY): Pending {
  try {
    const p = JSON.parse(store.getSetting(key) ?? "{}") as Pending;
    return p && typeof p === "object" ? p : {};
  } catch {
    return {};
  }
}

/** Counts an event, kept until it can be sent (a session started with no signal still counts). */
export function count(store: SettingsStore, event: UsageEvent, key = PENDING_KEY) {
  const p = pending(store, key);
  // Capped, so a long spell without signal can't build up an endless queue.
  p[event] = Math.min((p[event] ?? 0) + 1, 1000);
  store.setSetting(key, JSON.stringify(p));
}

/** Takes off what was sent; anything counted meanwhile stays for next time. */
export function sent(store: SettingsStore, report: Pending, key = PENDING_KEY) {
  const p = pending(store, key);
  for (const [event, n] of Object.entries(report) as [UsageEvent, number][]) {
    const left = (p[event] ?? 0) - n;
    if (left > 0) p[event] = left;
    else delete p[event];
  }
  store.setSetting(key, JSON.stringify(p));
}

const ANSWERED_KEY = "usageEvidenceAnswered";
/** "Share my counts as evidence" hasn't been answered yet, here or with the switch. A yes from before the question stands. */
export const stillToAsk = (store: SettingsStore) =>
  store.getSetting(ANSWERED_KEY) !== "1" && store.getSetting(EVIDENCE_ON_KEY) !== "1";
/** Yes or no: not asked again. */
export const answered = (store: SettingsStore) => store.setSetting(ANSWERED_KEY, "1");

/** How long an EMER took to reach this phone. A phone's clock can be a little behind the server's: that's 0. */
export function emerBand(tookMs: number): UsageEvent {
  if (tookMs <= 10_000) return "emerIn10s";
  if (tookMs <= 30_000) return "emerIn30s";
  return tookMs <= 60_000 ? "emerIn60s" : "emerLater";
}

export const hasPending = (p: Pending) => Object.values(p).some((n) => (n ?? 0) > 0);
