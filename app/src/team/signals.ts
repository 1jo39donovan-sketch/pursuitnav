// Team signals: Locate, EMER and area searches. Sent and kept like team
// messages (sealed on the phone with the team key, so the server can't read
// them; kept like messages; gone after 12 hours at most), but they drive the app
// rather than being read as notes. An older app can't read them and ignores
// them. Pure, so it can be tested.
import { spokenCallsign } from "../navigation/callsign";
import type { MessagePlace, SealedMessage } from "./messages";

export type SignalKind =
  /** Asks one colleague's phone for its position now. */
  | "locate"
  /** The answer to a Locate, back to whoever asked. */
  | "located"
  /** An emergency location for the whole team: officers need urgent assistance. */
  | "emer"
  /** Stands an EMER down (ref: the EMER). */
  | "emer-end"
  /** This crew is going to an EMER (ref: the EMER). */
  | "responding"
  /** This crew has seen an EMER but can't attend (ref: the EMER). */
  | "emer-seen"
  /** The address of an EMER or search already sent (ref: its request ID): neither waits for it. */
  | "address"
  /** An area search: a centre and a radius, for the team to join. */
  | "search"
  | "search-join"
  | "search-leave"
  | "search-end";

const KINDS: readonly SignalKind[] = [
  "locate",
  "located",
  "emer",
  "emer-end",
  "responding",
  "emer-seen",
  "address",
  "search",
  "search-join",
  "search-leave",
  "search-end",
];

/** How long each is kept on the server. */
export const SIGNAL_KEEP_MS: Record<SignalKind, number> = {
  locate: 2 * 60_000,
  located: 15 * 60_000,
  emer: 60 * 60_000,
  "emer-end": 60 * 60_000,
  responding: 60 * 60_000,
  "emer-seen": 60 * 60_000,
  // The EMER's; sent with what's left of its EMER or search instead (addressKeepMs).
  address: 60 * 60_000,
  search: 4 * 3600_000,
  "search-join": 4 * 3600_000,
  "search-leave": 4 * 3600_000,
  "search-end": 4 * 3600_000,
};

/** The shortest time the server keeps anything. */
const KEEP_MIN_MS = 60_000;
/**
 * How long to keep the address that follows an EMER or search raised at
 * `raisedAt`, so it's deleted with it and never outlasts it: what's left of
 * its time, less a minute for a slow send. Null: too little left to send it.
 */
export function addressKeepMs(sig: "emer" | "search", raisedAt: number, now: number): number | null {
  // Never more than the full time, whatever the phone's clock does meanwhile.
  const gone = Math.max(0, now - raisedAt);
  const left = SIGNAL_KEEP_MS[sig] - gone - KEEP_MIN_MS;
  return left >= KEEP_MIN_MS ? left : null;
}

/** A Locate not answered in this long: probably not open on their phone. */
export const LOCATE_WAIT_MS = 45_000;
/** Search radii offered. */
export const SEARCH_RADII = [300, 600, 1000] as const;

/** What's sealed. */
export interface SignalBody {
  v: 1;
  sig: SignalKind;
  /** Sender's callsign (or own name, on none). */
  cs: string;
  /** Sender's own name, in a permanent team. */
  n?: string;
  /** A member ID, or null for everyone. */
  to: string | null;
  /**
   * The signal this one is about (a Locate answered, an EMER stood down, a
   * search joined). On an EMER: the request ID of the same EMER sent before
   * the phone had a position (withPositions).
   */
  ref?: string;
  place?: MessagePlace;
  text?: string;
  /** EMER: whose emergency it is, when raised on a colleague or on yourself. */
  onCs?: string;
  /** Search: radius in metres. */
  r?: number;
  /** Located / EMER on a callsign: when the position was taken, ms since 1970. */
  fixAt?: number;
  /** Located: at a police station, so the exact spot isn't given. */
  station?: boolean;
  /** The sender's request ID for this action (one EMER hold, one tap), so the sender can see it arrived after a timeout. */
  rid?: string;
}

export interface Signal extends SignalBody {
  id: string;
  from: string;
  at: number;
  expiresAt: number;
  mine: boolean;
  /** An EMER sent before its phone had a position: the one that brought it, and when. Stood down with it. */
  positionId?: string;
  positionAt?: number;
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const str = (s: unknown, max: number) => (typeof s === "string" ? s.slice(0, max) : undefined);

/** A signal as this phone sees it, or null: not a signal, run out, or for someone else. */
export function toSignal(m: SealedMessage, raw: unknown, me: string, now: number): Signal | null {
  const b = raw as Partial<SignalBody> | null;
  if (!b || b.v !== 1 || !KINDS.includes(b.sig as SignalKind) || m.expiresAt <= now) return null;
  const mine = m.from === me;
  if (!mine && b.to != null && b.to !== me) return null;
  const p = b.place;
  const place =
    p && finite(p.lat) && finite(p.lng) ? { lat: p.lat, lng: p.lng, label: String(p.label ?? "").slice(0, 120) } : undefined;
  const sig = b.sig as SignalKind;
  // An EMER can come before its position: help is asked for at once, and the position follows.
  if ((sig === "search" || sig === "address") && !place) return null;
  if ((sig === "emer-end" || sig === "responding" || sig === "emer-seen" || sig === "address" || sig.startsWith("search-")) && typeof b.ref !== "string")
    return null;
  return {
    v: 1,
    sig,
    cs: str(b.cs, 20) || "No callsign",
    ...(typeof b.n === "string" && b.n ? { n: b.n.slice(0, 20) } : {}),
    to: typeof b.to === "string" ? b.to : null,
    ...(typeof b.ref === "string" ? { ref: b.ref.slice(0, 40) } : {}),
    ...(place ? { place } : {}),
    ...(typeof b.text === "string" && b.text.trim() ? { text: b.text.slice(0, 140) } : {}),
    ...(typeof b.onCs === "string" ? { onCs: b.onCs.slice(0, 20) } : {}),
    ...(finite(b.r) ? { r: Math.min(2000, Math.max(100, Math.round(b.r))) } : {}),
    ...(finite(b.fixAt) ? { fixAt: b.fixAt } : {}),
    ...(b.station === true ? { station: true } : {}),
    ...(typeof b.rid === "string" ? { rid: b.rid.slice(0, 64) } : {}),
    id: m.id,
    from: m.from,
    at: m.at,
    expiresAt: m.expiresAt,
    mine,
  };
}

/**
 * EMERs and searches with the address that followed them. Only the words
 * change, never the position, and only from whoever sent the EMER or search.
 */
export function withAddresses(signals: readonly Signal[]): Signal[] {
  const labels = new Map<string, string>();
  for (const s of signals) if (s.sig === "address" && s.place?.label) labels.set(`${s.from}|${s.ref}`, s.place.label);
  return signals
    .filter((s) => s.sig !== "address")
    .map((s) => {
      const label = (s.sig === "emer" || s.sig === "search") && s.rid ? labels.get(`${s.from}|${s.rid}`) : undefined;
      return label && s.place ? { ...s, place: { ...s.place, label } } : s;
    });
}

/**
 * EMERs sent before the phone had a position, with the position that followed.
 * It comes as a second EMER naming the first, so an app too old to show the
 * first still alerts on it; here the two are one, under the first one's ID,
 * and it isn't announced twice. Only from the phone that sent the first.
 */
export function withPositions(signals: readonly Signal[]): Signal[] {
  const firsts = new Map<string, string>();
  for (const s of signals) if (s.sig === "emer" && s.rid && !s.ref) firsts.set(`${s.from}|${s.rid}`, s.id);
  const same = new Map<string, string>();
  const position = new Map<string, Signal>();
  for (const s of signals) {
    if (s.sig !== "emer" || !s.ref || !s.place) continue;
    const id = firsts.get(`${s.from}|${s.ref}`);
    if (!id) continue;
    same.set(s.id, id);
    position.set(id, s);
  }
  return signals
    .filter((s) => !same.has(s.id))
    .map((s) => {
      const p = position.get(s.id);
      if (p) return { ...s, place: p.place, ...(p.fixAt ? { fixAt: p.fixAt } : {}), positionId: p.id, positionAt: p.at };
      return s.ref && same.has(s.ref) ? { ...s, ref: same.get(s.ref) } : s;
    });
}

/** Positions of this phone's EMERs that reached the team after the EMER was stood down, to be taken back. */
export function latePositions(signals: readonly Signal[]): string[] {
  return signals
    .filter((s) => s.mine && s.positionId && signals.some((e) => e.sig === "emer-end" && e.ref === s.id && e.at <= s.positionAt!))
    .map((s) => s.positionId!);
}

/** An EMER still waiting for a position to follow it. */
export interface WaitingEmer {
  rid: string;
  raisedAt: number;
  text?: string;
}

/** One kept over a restart, or null. */
export function parseWaiting(kept: string): WaitingEmer | null {
  try {
    const w = JSON.parse(kept) as Partial<WaitingEmer> | null;
    if (typeof w?.rid !== "string" || !finite(w.raisedAt)) return null;
    return { rid: w.rid, raisedAt: w.raisedAt, ...(typeof w.text === "string" ? { text: w.text } : {}) };
  } catch {
    return null;
  }
}

/** What to do before this phone can send an EMER, or null: said on the button before it's needed, not only once it's held. */
export function emerBlocked(inTeam: boolean, callsign: string): string | null {
  if (!inTeam) return "Join or start a team first";
  return callsign.trim() ? null : "Add your callsign first";
}

/** Where an EMER is, or that it isn't known yet. */
export function emerPlaceText(e: Signal): string {
  return e.place?.label ?? "Position not known yet";
}

// ---- Locate ----

/** Locates sent to this phone not yet answered, oldest first. */
export function locatesToAnswer(signals: readonly Signal[], answered: ReadonlySet<string>): Signal[] {
  return signals.filter((s) => s.sig === "locate" && !s.mine && !answered.has(s.id)).sort((a, b) => a.at - b.at);
}

export interface LocateStatus {
  request: Signal;
  answer: Signal | null;
  /** Asked a while ago and no answer: BlueRoute probably isn't open on their phone. */
  noAnswer: boolean;
}

/** Locates this phone sent, newest first, with their answers. */
export function myLocates(signals: readonly Signal[], now: number): LocateStatus[] {
  return signals
    .filter((s) => s.sig === "locate" && s.mine)
    .sort((a, b) => b.at - a.at)
    .map((request) => {
      const answer = signals.find((s) => s.sig === "located" && !s.mine && s.ref === request.id) ?? null;
      return { request, answer, noAnswer: !answer && now - request.at > LOCATE_WAIT_MS };
    });
}

/** Answers to this phone's Locates (newest first). */
export function locatedForMe(signals: readonly Signal[]): Signal[] {
  return signals.filter((s) => s.sig === "located" && !s.mine).sort((a, b) => b.at - a.at);
}

/** What the person located is told: who asked. */
export function locatedYouText(asker: string): string {
  return `${asker} located you. Your position was sent once.`;
}

// ---- EMER ----

export interface EmerState {
  emer: Signal;
  /** The EMER's callsign: whose emergency it is, else who raised it. */
  who: string;
  responders: string[];
  /** Crews who've seen it but can't attend (B7): shown to everyone, the raiser included. */
  seenBy: string[];
  /** Responding from this phone. */
  imResponding: boolean;
}

/**
 * EMERs still live (not stood down, not run out), newest first. One per
 * sender and person it's about: a new raise from the same phone for the same
 * person replaces its older one (B16, stress test 4 Dec: one phone had five
 * live EMERs), and standing it down doesn't bring the older one back. One
 * phone raising for two colleagues keeps both (finding 15).
 */
export function liveEmers(signals: readonly Signal[], now: number): EmerState[] {
  const ended = new Set(signals.filter((s) => s.sig === "emer-end").map((s) => s.ref));
  const newest = new Map<string, Signal>();
  for (const s of signals) {
    if (s.sig !== "emer" || s.expiresAt <= now) continue;
    const key = `${s.from}|${emerSubject(s)}`;
    const had = newest.get(key);
    if (!had || s.at > had.at) newest.set(key, s);
  }
  const newestFrom = new Map([...newest].filter(([, s]) => !ended.has(s.id)));
  return [...newestFrom.values()]
    .sort((a, b) => b.at - a.at)
    .map((emer) => {
      const going = signals.filter((s) => s.sig === "responding" && s.ref === emer.id);
      const goingCs = new Set(going.map((s) => s.cs));
      const seen = signals.filter((s) => s.sig === "emer-seen" && s.ref === emer.id && !goingCs.has(s.cs));
      return {
        emer,
        who: emer.onCs || emer.cs,
        responders: [...goingCs],
        seenBy: [...new Set(seen.map((s) => s.cs))],
        imResponding: going.some((s) => s.mine),
      };
    });
}

/** EMERs that ran out by themselves (an hour), not stood down: said when they go (B15). */
export function autoEnded(signals: readonly Signal[], now: number): Signal[] {
  const ended = new Set(signals.filter((s) => s.sig === "emer-end").map((s) => s.ref));
  return signals.filter((s) => s.sig === "emer" && !ended.has(s.id) && s.expiresAt <= now);
}

/** "EMER TEST-6 ended automatically (1 h)". */
export function autoEndedText(e: Signal): string {
  return `EMER ${e.onCs || e.cs} ended automatically (1 h)`;
}

/** What a search card says about its driving: never less than before (B10), and when it's stopped. */
export function coverageSummary(
  m: Record<Freshness, number>,
  mostSoFar: number,
): { text: string; total: number } {
  const total = Math.max(mostSoFar, m.fresh + m.recent + m.old);
  const km = (n: number) => (n < 1000 ? `${Math.round(n / 10) * 10} m` : `${(n / 1000).toFixed(1)} km`);
  if (total < 25) return { text: "Nothing driven inside the area yet", total };
  const lately = m.fresh >= 25 ? `${km(m.fresh)} in the last 10 min` : "no driving in the last 10 min";
  return { text: `${km(total)} driven inside the area: ${lately}`, total };
}

/** Who stood an EMER down, for the crews who saw it: "Stood down by NI-31". */
export function stoodDown(signals: readonly Signal[]): { ref: string; by: string; at: number }[] {
  return signals
    .filter((s) => s.sig === "emer-end" && s.ref)
    .map((s) => ({ ref: s.ref!, by: s.cs, at: s.at }));
}

/** The headline on the alert. */
export function emerHeadline(e: EmerState): string {
  return `${e.who} needs urgent assistance`;
}

/**
 * What's said aloud when an EMER arrives, after three beeps, by the phone's
 * voice when the recorded clips can't: the same sentence the clips make,
 * "Charlie November two one Earlies, needs urgent assistance."
 */
export function spokenEmer(e: EmerState): string {
  return `${spokenCallsign(e.who)}, needs urgent assistance.`;
}

// ---- Area search ----

export interface SearchState {
  search: Signal;
  /** Member IDs searching: whoever started it, then anyone who joined and hasn't left. */
  units: string[];
  imIn: boolean;
}

/** Area searches still going, newest first. */
export function liveSearches(signals: readonly Signal[], me: string, now: number): SearchState[] {
  const ended = new Set(signals.filter((s) => s.sig === "search-end").map((s) => s.ref));
  return signals
    .filter((s) => s.sig === "search" && !ended.has(s.id) && s.expiresAt > now)
    .sort((a, b) => b.at - a.at)
    .map((search) => {
      const units = new Set([search.from]);
      signals
        .filter((s) => (s.sig === "search-join" || s.sig === "search-leave") && s.ref === search.id)
        .sort((a, b) => a.at - b.at)
        .forEach((s) => (s.sig === "search-join" ? units.add(s.from) : units.delete(s.from)));
      return { search, units: [...units], imIn: units.has(me) };
    });
}

export type Freshness = "fresh" | "recent" | "old";
/** Searched in the last 10 minutes; 10 to 30; longer ago. */
export function freshness(ageMs: number): Freshness {
  return ageMs < 10 * 60_000 ? "fresh" : ageMs < 30 * 60_000 ? "recent" : "old";
}
export const FRESHNESS_TEXT: Record<Freshness, string> = {
  fresh: "under 10 min",
  recent: "10–30 min",
  old: "over 30 min",
};

interface Point {
  lat: number;
  lng: number;
}
interface TrackPoint extends Point {
  at: number;
}

export function metres(a: Point, b: Point): number {
  const dLat = (b.lat - a.lat) * 111_320;
  const dLng = (b.lng - a.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

/** Two track points further apart than this in time aren't joined (a gap, not a road driven). */
const TRACK_GAP_MS = 3 * 60_000;
/** Nor further apart than this in distance. */
const TRACK_JUMP_M = 400;

export interface CoveredPiece {
  points: Point[];
  freshness: Freshness;
}

/**
 * The roads driven inside a search since it started, cut into pieces by how
 * long ago each was driven: drawn green, amber and brown on the map.
 */
export function searchCoverage(
  search: Signal,
  tracks: readonly (readonly TrackPoint[])[],
  now: number,
): { pieces: CoveredPiece[]; metres: Record<Freshness, number> } {
  const centre = search.place!;
  const r = search.r ?? 600;
  const pieces: CoveredPiece[] = [];
  const total: Record<Freshness, number> = { fresh: 0, recent: 0, old: 0 };
  for (const track of tracks) {
    let piece: CoveredPiece | null = null;
    for (let i = 1; i < track.length; i++) {
      const a = track[i - 1]!;
      const b = track[i]!;
      const ok =
        a.at >= search.at &&
        b.at - a.at <= TRACK_GAP_MS &&
        metres(a, b) <= TRACK_JUMP_M &&
        metres(a, centre) <= r &&
        metres(b, centre) <= r;
      if (!ok) {
        piece = null;
        continue;
      }
      const f = freshness(now - b.at);
      total[f] += metres(a, b);
      if (piece && piece.freshness === f) piece.points.push(b);
      else {
        piece = { points: [a, b], freshness: f };
        pieces.push(piece);
      }
    }
  }
  return { pieces, metres: total };
}

/** "3.4 km driven: 1.2 km in the last 10 min". */
export function coverageText(m: Record<Freshness, number>): string {
  const km = (n: number) => (n < 1000 ? `${Math.round(n / 10) * 10} m` : `${(n / 1000).toFixed(1)} km`);
  const all = m.fresh + m.recent + m.old;
  if (all < 25) return "Nothing driven inside the area yet";
  return `${km(all)} driven inside the area: ${km(m.fresh)} in the last 10 min`;
}

/** A circle as a closed line, for the map. */
export function circleRing(centre: Point, radiusM: number, steps = 48): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    const dLat = (radiusM * Math.cos(t)) / 111_320;
    const dLng = (radiusM * Math.sin(t)) / (111_320 * Math.cos((centre.lat * Math.PI) / 180));
    ring.push([centre.lng + dLng, centre.lat + dLat]);
  }
  return ring;
}

// ---- On the maps ----

/** EMERs as points (flashing red and white on the maps), and searches as their circle and the roads driven. */
export function signalFeatures(
  emers: readonly EmerState[],
  searches: readonly { state: SearchState; pieces: readonly CoveredPiece[] }[],
): GeoJSON.Feature[] {
  const out: GeoJSON.Feature[] = [];
  for (const { state, pieces } of searches) {
    const s = state.search;
    out.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: circleRing(s.place!, s.r ?? 600) },
      properties: { line: "search" },
    });
    for (const p of pieces)
      out.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: p.points.map((q) => [q.lng, q.lat]) },
        properties: { line: p.freshness },
      });
  }
  for (const e of emers) {
    if (!e.emer.place) continue;
    out.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [e.emer.place.lng, e.emer.place.lat] },
      // Just "EMER": its place may be where it was set, not where the sender is,
      // so a callsign there would put them in the wrong place (Josh, 5 Dec).
      // The banner, the list and the spoken alert still say who raised it.
      properties: { id: `emer:${e.emer.id}`, name: "EMER", emer: true },
    });
  }
  return out;
}

/** Who an EMER is about, for telling two apart: the colleague it was raised for, else the sender. */
function emerSubject(s: Signal): string {
  return (s.onCs || s.cs || "").trim().replace(/[\s-]+/g, "").toUpperCase();
}
