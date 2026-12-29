// Changing a team's code, and removing someone from it. Both are the same
// step: the team gets a new code, and everyone staying is moved to it. Only
// the phone that started the team can do it.
//
// The new code reaches the others through the server, sealed with the old one
// so the server can't read it, and the server hands it only to the phones
// picked here. The codes from before go with the team, sealed with the new
// one, so messages sent before the change (a live EMER, a caution) still open.
// Pure, so it can be tested.
import type { SealedMember } from "../api/teams";
import { newTeamCode, normaliseCode, open, seal, teamKeys, type RandomBytes } from "./crypto";
import { SAME_CALLSIGN_LIVE_MS } from "./people";

/** Earlier codes kept: messages last 12 hours at most, so few are ever needed. */
const MAX_BEFORE = 20;

/** A phone in the team, whether or not it shares its position. */
export interface TeamPhone {
  memberId: string;
  callsign: string;
  me: boolean;
  /** When the server last heard from it; 0 if it has dropped off the list. */
  updatedAt: number;
}

/** Every phone the server lists, and how many of them this phone can't make out (no callsign it can read). */
export function phonesIn(
  key: Uint8Array,
  members: readonly SealedMember[],
  myId: string,
): { phones: TeamPhone[]; unknown: number } {
  const phones: TeamPhone[] = [];
  for (const m of members) {
    const raw = open(key, m.blob) as { cs?: unknown } | null;
    if (raw && typeof raw.cs === "string")
      phones.push({ memberId: m.memberId, callsign: raw.cs.slice(0, 20), me: m.memberId === myId, updatedAt: m.updatedAt });
  }
  return { phones, unknown: members.length - phones.length };
}

const norm = (callsign: string) => callsign.replace(/[\s-]+/g, "").toUpperCase();

/**
 * The phones that move to the new code: those in the team now, and those seen
 * in it earlier that have dropped off (locked for a while), without the one
 * being removed. An entry the removed phone left behind under its callsign
 * goes too; another phone still updating under the same callsign stays.
 */
export function whoComes(
  phones: readonly TeamPhone[],
  seenEarlier: readonly TeamPhone[],
  remove: TeamPhone | null,
  now: number,
): string[] {
  const here = new Set(phones.map((p) => p.memberId));
  return [...phones, ...seenEarlier.filter((p) => !here.has(p.memberId))]
    .filter((p) => !p.me)
    .filter((p) => {
      if (!remove) return true;
      if (p.memberId === remove.memberId) return false;
      return norm(p.callsign) !== norm(remove.callsign) || (here.has(p.memberId) && now - p.updatedAt <= SAME_CALLSIGN_LIVE_MS);
    })
    .map((p) => p.memberId);
}

/** A new code, and what the server needs to move the team to it. */
export function newCodeFor(code: string, earlier: readonly string[], random: RandomBytes) {
  const next = normaliseCode(newTeamCode(random))!;
  const to = teamKeys(next);
  return {
    code: next,
    to: to.teamId,
    sealedCode: seal(teamKeys(code).key, { v: 1, code: next }, random),
    before: seal(to.key, { v: 1, codes: [code, ...earlier].slice(0, MAX_BEFORE) }, random),
  };
}

/** The new code, opened with the old one's key; null if it isn't one. */
export function openNewCode(key: Uint8Array, sealed: string): string | null {
  const raw = open(key, sealed) as { v?: unknown; code?: unknown } | null;
  return raw?.v === 1 && typeof raw.code === "string" ? normaliseCode(raw.code) : null;
}

/** The team's earlier codes, newest first. */
export function openEarlierCodes(key: Uint8Array, sealed: string | undefined): string[] {
  if (!sealed) return [];
  const raw = open(key, sealed) as { v?: unknown; codes?: unknown } | null;
  if (raw?.v !== 1 || !Array.isArray(raw.codes)) return [];
  return raw.codes
    .map((c) => (typeof c === "string" ? normaliseCode(c) : null))
    .filter((c): c is string => c !== null)
    .slice(0, MAX_BEFORE);
}

/** Opens a message with the team's key, or an earlier one if it was sent before the code changed. */
export function openMessage(key: Uint8Array, earlierKeys: readonly Uint8Array[], blob: string): unknown {
  for (const k of [key, ...earlierKeys]) {
    const value = open(k, blob);
    if (value !== null) return value;
  }
  return null;
}
