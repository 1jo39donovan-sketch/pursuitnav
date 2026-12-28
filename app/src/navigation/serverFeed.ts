// What the pursuit screen shows from the server (road, limit, next junction),
// and when to say the connection is the problem. Pure, so it can be tested.
import type { PursuitInfo, PursuitLookup } from "../api/pursuit";

/** An answer older than this isn't shown: the car has moved on. Never a guess. */
export const STALE_MS = 10_000;

export interface PursuitFeed {
  info: PursuitInfo | null;
  /** When the last answer arrived, ms since 1970 (0: never). */
  okAt: number;
  /** Why the last request failed, when it was the connection: the network, or no answer in time. */
  trouble: "no-signal" | "no-answer" | null;
  /** Whether any answer (or failure) has come back yet. */
  asked?: boolean;
  /** A different road from one answer only, waiting for the next to agree before it's shown. */
  pending?: PursuitInfo | null;
  /** How many answers in a row have given the pending road. */
  pendingSeen?: number;
  /** When the shown junction was last in an answer (ms). A junction that vanished is held only briefly. */
  junctionAt?: number;
  /** Since when answers have disagreed with the shown road without settling on another (ms). */
  disputedSince?: number | null;
  /** The last answer said the phone is outside the area with road data. */
  outside?: boolean;
}

export const EMPTY_FEED: PursuitFeed = { info: null, okAt: 0, trouble: null };

/**
 * A single answer that loses the road (GPS drifted off it for a second) keeps
 * what was showing, for up to this long. Not a guess: it's the road the car
 * was matched to a moment ago, and the limit signed on it.
 */
export const HOLD_MS = 4_000;

export function nextFeed(feed: PursuitFeed, lookup: PursuitLookup, now: number): PursuitFeed {
  if (lookup.status === "ok") return { ...steadied(feed, lookup.info, now), asked: true, outside: false };
  // Outside the area: nothing to hold on to.
  if (lookup.status === "outside") return { ...EMPTY_FEED, asked: true, outside: true };
  const trouble = lookup.status === "no-signal" || lookup.status === "no-answer" ? lookup.status : null;
  return { ...feed, trouble, asked: true, outside: false };
}

/** Road, limit and junction as "—": answers can't agree which road the car is on. */
const unknownRoad = (info: PursuitInfo): PursuitInfo => ({
  ...info,
  road: null,
  speedLimitMph: null,
  nextJunction: null,
  roadShape: null,
});

/**
 * GPS a few metres off the road snaps to a side road, or to none, for one
 * answer at a time: the screen flickered between the road and "—" or a side
 * street. A new road is shown once two answers in a row agree; one answer with
 * no road keeps the road (and its junction) for a few seconds.
 */
function steadied(feed: PursuitFeed, info: PursuitInfo, now: number): PursuitFeed {
  const cur = feed.info;
  const recent = cur != null && now - feed.okAt <= HOLD_MS;
  const fresh = (i: PursuitInfo): PursuitFeed => ({
    info: i,
    okAt: now,
    trouble: null,
    pending: null,
    pendingSeen: 0,
    junctionAt: i.nextJunction ? now : undefined,
    disputedSince: null,
  });
  // Showing "—" because answers disagreed: a road comes back once two in a row agree.
  if (recent && cur && !cur.road && feed.disputedSince != null && info.road != null) {
    const seen = feed.pending?.road === info.road ? (feed.pendingSeen ?? 1) + 1 : 1;
    if (seen >= 2) return fresh(info);
    return { ...fresh(unknownRoad(info)), pending: info, pendingSeen: seen, disputedSince: feed.disputedSince };
  }
  if (!cur?.road || !recent) return fresh(info);
  if (info.road == null) {
    // Lost the road for one answer: keep it, with the newer house number if there is one.
    return { ...feed, info: { ...cur, near: info.near ?? cur.near }, trouble: null };
  }
  if (info.road === cur.road) {
    if (info.nextJunction) return fresh(info);
    // Same road: a junction that vanished for an answer or two stays for a few
    // seconds, unless it was just reached. Never for good: it stayed at 120 m
    // after 60 answers without one (review, 27 Dec 2026).
    const keep =
      cur.nextJunction != null && cur.nextJunction.distanceM > 25 && now - (feed.junctionAt ?? 0) <= HOLD_MS;
    return { ...fresh({ ...info, nextJunction: keep ? cur.nextJunction : null }), junctionAt: keep ? feed.junctionAt : undefined };
  }
  // Another road: shown once the next answer agrees. The side road at the
  // junction being passed needs one more: GPS sits on it for a couple of
  // answers as the car goes by (9 Nov drive: "Bedford Road" and "Aristotle
  // Road" flashed up while driving along Clapham Road).
  const seen = feed.pending?.road === info.road ? (feed.pendingSeen ?? 1) + 1 : 1;
  if (seen >= (sideRoadAtJunction(cur, info.road) ? 3 : 2)) return fresh(info);
  // Answers flipping between other roads never settle: the old road and limit
  // were held for good (review, 27 Dec 2026). After a few seconds of that, "—".
  const disputedSince = feed.disputedSince ?? now;
  if (now - disputedSince > HOLD_MS) {
    return { ...fresh(unknownRoad(info)), pending: info, pendingSeen: seen, disputedSince };
  }
  return {
    ...feed,
    info: { ...cur, near: info.near ?? cur.near },
    okAt: now,
    trouble: null,
    pending: info,
    pendingSeen: seen,
    disputedSince,
  };
}

/** Close enough to a junction that GPS may sit on the side road for a moment. */
const AT_JUNCTION_M = 40;
const parts = (name: string) => name.split("/").map((p) => p.trim().toLowerCase());

/** Whether `road` is one of the roads at the junction just ahead. */
function sideRoadAtJunction(cur: PursuitInfo, road: string): boolean {
  const j = cur.nextJunction;
  if (!j || j.distanceM > AT_JUNCTION_M) return false;
  const atJunction = new Set(parts(j.name));
  return parts(road).some((p) => atJunction.has(p));
}

/** The server's answer if it's recent enough to show; null otherwise (shown as "—"). */
export function shownInfo(feed: PursuitFeed, now: number): PursuitInfo | null {
  return feed.info && now - feed.okAt <= STALE_MS ? feed.info : null;
}

export interface FeedNote {
  /** A banner title when the connection is the problem ("NO SIGNAL", "NO ANSWER"); else a plain note. */
  title: string | null;
  text: string;
}

/** The line under the readouts, if one's needed. "No signal" only when the network itself failed. */
export function feedNote(feed: PursuitFeed, now: number): FeedNote | null {
  const shown = shownInfo(feed, now);
  const then = shown
    ? "road, limit and junction may be out of date."
    : "road, limit and junction show “—” until it’s back.";
  if (feed.trouble === "no-signal") return { title: "NO SIGNAL", text: `No connection: ${then}` };
  if (feed.trouble === "no-answer") return { title: "NO ANSWER", text: `The server isn’t answering: ${then}` };
  if (feed.outside) {
    return { title: null, text: "Outside the area BlueRoute has road data for: road, limit and junction show “—”." };
  }
  // Just opened: the first answer is on its way.
  if (!shown && !feed.asked) return { title: null, text: "Finding the road…" };
  if (!shown) {
    return { title: null, text: "Road, limit and junction need the BlueRoute server. Showing “—” until it answers." };
  }
  return null;
}
