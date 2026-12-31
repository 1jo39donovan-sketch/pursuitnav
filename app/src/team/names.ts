// A person's own name and their callsign (Josh, 30 Dec 2026): in a permanent
// team each member has a name of their own, usually a badge number, and one
// callsign can carry several of them, as a car or a minibus does. In a
// 12-hour team there's only the callsign.

/** Longest name or callsign kept. */
export const MAX_WHO = 20;

export interface Who {
  callsign: string;
  /** Their own name; none in a 12-hour team, or from an older app. */
  name?: string;
}

const same = (s: string) => s.trim().replace(/[\s-]+/g, "").toUpperCase();
export const sameCallsign = (a: string, b: string) => same(a) !== "" && same(a) === same(b);

/** What this phone signs with: the callsign, or on none, the person's own name. */
export function signature(callsign: string, name: string): { cs: string; n?: string } {
  const n = name.trim().slice(0, MAX_WHO);
  return { cs: callsign.trim().slice(0, MAX_WHO) || n, ...(n ? { n } : {}) };
}

/** A name out of what a colleague's phone sealed. */
export const readName = (raw: unknown): { name?: string } => {
  const n = (raw as { n?: unknown } | null)?.n;
  return typeof n === "string" && n.trim() ? { name: n.trim().slice(0, MAX_WHO) } : {};
};

/** Someone in a list: "4471 · NI-31", or the one they have. */
export const whoLabel = (w: Who) => (w.name && !sameCallsign(w.name, w.callsign) ? `${w.name} · ${w.callsign}` : w.callsign);

/** Who sent something: "NI-31 (4471)", or the one they have. */
export const byLabel = (s: { cs: string; n?: string }) => (s.n && !sameCallsign(s.n, s.cs) ? `${s.cs} (${s.n})` : s.cs);

export interface OnCallsign {
  callsign: string;
  names: string[];
  memberIds: string[];
}

/** Each callsign in use by the people signed on, with who's on it, in order. */
export function callsignsInUse(people: readonly (Who & { memberId: string; signedOff?: boolean })[]): OnCallsign[] {
  const by = new Map<string, OnCallsign>();
  for (const p of people) {
    if (p.signedOff || !p.name || !p.callsign.trim() || p.callsign === "No callsign" || sameCallsign(p.name, p.callsign)) continue;
    const key = same(p.callsign);
    const had = by.get(key);
    if (had) {
      had.names.push(p.name);
      had.memberIds.push(p.memberId);
    } else by.set(key, { callsign: p.callsign, names: [p.name], memberIds: [p.memberId] });
  }
  return [...by.values()].sort((a, b) => a.callsign.localeCompare(b.callsign, "en", { numeric: true }));
}

/** Found by name or callsign, however it's spaced. */
export const matches = (w: Who, typed: string) => {
  const q = same(typed);
  return !!q && [w.name ?? "", w.callsign].some((s) => same(s).includes(q));
};

/** People on one callsign this close together are one vehicle on the map. */
export const TOGETHER_M = 100;

/**
 * One point for a vehicle, not one per person in it. Someone away from it
 * (on foot) keeps their own point, under their own name. `list` is newest first.
 */
export function asVehicles<T extends Who & { me: boolean }>(
  list: readonly T[],
  apart: (a: T, b: T) => number,
): (T & { label: string })[] {
  const kept: (T & { label: string })[] = [];
  // This phone's own vehicle first, so a crewmate beside it isn't drawn as another.
  for (const p of [...list.filter((x) => x.me), ...list.filter((x) => !x.me)]) {
    const crew = p.name ? kept.filter((k) => k.name && sameCallsign(k.callsign, p.callsign)) : [];
    if (crew.some((k) => apart(k, p) <= TOGETHER_M)) continue;
    kept.push({ ...p, label: crew.length ? whoLabel(p) : p.callsign });
  }
  return kept.filter((k) => !k.me);
}
