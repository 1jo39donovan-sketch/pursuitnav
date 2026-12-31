// Permanent teams on the phone: joined once by an invite, and kept until this
// phone leaves, is removed, or doesn't use it for 90 days. What's shared
// while signed on is an ordinary team (TeamProvider), under a code nobody
// ever sees. Pure, so it can be tested; useStanding.ts does the asking.
//
// The server is never trusted with who's who. An invite carries a secret it
// doesn't have: the person joining seals their callsign and public key with
// it, and the admin's phone opens them, so the server can't put its own key
// in their place and be given the team's.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";

import type { NewMemberKey, StandingAnswer } from "../api/standing";
import { resealMapKey } from "../doors/teamDoors";
import { openBox, sealTo, type PhoneKeys } from "./box";
import { newCodeFor } from "./codeChange";
import { INVITE_MARK, newTeamCode, normaliseCode, open, randomHex, seal, teamKeys, type RandomBytes } from "./crypto";

export const MAX_NAME = 30;

/** What this phone keeps about its permanent team, in secure storage. */
export interface SavedStanding extends PhoneKeys {
  v: 1;
  id: string;
  memberId: string;
  token: string;
  /** Null while waiting to be let in. */
  code: string | null;
  name: string;
}

export interface StandingMember {
  memberId: string;
  callsign: string;
  admin: boolean;
  me: boolean;
}

/** Someone waiting to be let in. */
export interface StandingAsk {
  memberId: string;
  /** Null if it can't be read, so they can't be let in. */
  callsign: string | null;
}

export interface StandingTeam {
  code: string;
  name: string;
  rev: number;
  admin: boolean;
  members: StandingMember[];
  asks: StandingAsk[];
}

export function parseSaved(text: string): SavedStanding | null {
  try {
    const s = JSON.parse(text || "null") as Partial<SavedStanding> | null;
    if (!s || s.v !== 1) return null;
    for (const k of ["id", "memberId", "token", "secret", "pub"] as const) if (typeof s[k] !== "string") return null;
    return { ...(s as SavedStanding), code: normaliseCode(s.code ?? ""), name: String(s.name ?? "") };
  } catch {
    return null;
  }
}

// ---- Invites ----

const CODE = "[0-9A-Za-z]{4}(?:[-\\s]?[0-9A-Za-z]{4}){5}";

export function newInvite(random: RandomBytes): string {
  return `${INVITE_MARK}-${newTeamCode(random)}`;
}

/** The invite's secret in pasted text (the whole message, say); null if there isn't one. */
export function inviteIn(text: string): string | null {
  const m = new RegExp(`(?:^|[^0-9A-Za-z])${INVITE_MARK}[-\\s]?(${CODE})(?![0-9A-Za-z])`, "i").exec(text);
  return m ? normaliseCode(m[1]!) : null;
}

/** What the server knows an invite by, and the key only its two ends have. */
export function inviteKeys(secret: string): { inviteId: string; key: Uint8Array } {
  const bytes = utf8ToBytes(normaliseCode(secret) ?? "");
  return {
    inviteId: bytesToHex(sha256(concatBytes(utf8ToBytes("blueroute invite id:"), bytes))).slice(0, 32),
    key: sha256(concatBytes(utf8ToBytes("blueroute invite key:"), bytes)),
  };
}

export const inviteMessage = (invite: string, name: string) =>
  `Join ${name} on BlueRoute: go to Session → Team → Join, and paste this message. It works once, within 24 hours. If it says the team isn’t found, update BlueRoute first.\n\nInvite: ${invite}`;

/** Part of an invite: some of it was left out, or something else ran into it. */
export const brokenInvite = (text: string) =>
  inviteIn(text) === null && new RegExp(`(?:^|[^0-9A-Za-z])${INVITE_MARK}-[0-9A-Za-z]{4}(?:-|$)`, "i").test(text.trim());

// ---- What's sealed ----

interface Info {
  cs: string;
  pub: string;
}
const toInfo = (raw: unknown): Info | null => {
  const i = raw as Partial<Info> | null;
  return i && typeof i.cs === "string" && typeof i.pub === "string" && /^[0-9a-f]{64}$/.test(i.pub)
    ? { cs: i.cs.slice(0, 20) || "No callsign", pub: i.pub }
    : null;
};
const sealInfo = (key: Uint8Array, info: Info, random: RandomBytes) => seal(key, { v: 1, ...info }, random);

const newMe = (random: RandomBytes, keys: PhoneKeys) => ({
  v: 1 as const,
  memberId: randomHex(random, 16),
  token: randomHex(random, 24),
  ...keys,
});

/** A new team, with this phone as its admin: what to keep, and what the server's given. */
export function newStanding(name: string, callsign: string, keys: PhoneKeys, random: RandomBytes) {
  const code = normaliseCode(newTeamCode(random))!;
  const { teamId, key } = teamKeys(code);
  const saved: SavedStanding = { ...newMe(random, keys), id: randomHex(random, 16), code, name: name.trim().slice(0, MAX_NAME) };
  return {
    saved,
    first: {
      teamId,
      name: seal(key, { v: 1, name: saved.name }, random),
      key: sealTo(keys.pub, { v: 1, code }, random),
      info: sealInfo(key, { cs: callsign, pub: keys.pub }, random),
    },
  };
}

/** Answering an invite: the team's ID comes back from the server. */
export function newAsk(secret: string, callsign: string, keys: PhoneKeys, random: RandomBytes) {
  const { inviteId, key } = inviteKeys(secret);
  return { me: newMe(random, keys), inviteId, blob: sealInfo(key, { cs: callsign, pub: keys.pub }, random) };
}

export const sealInvite = (code: string, invite: string, random: RandomBytes) =>
  seal(teamKeys(code).key, { v: 1, invite: inviteIn(invite) }, random);

type Ask = Extract<StandingAnswer, { waiting: false }>["asks"][number];
type Loaded = Extract<StandingAnswer, { waiting: false }>;

function askInfo(key: Uint8Array, ask: Ask): Info | null {
  const secret = (open(key, ask.invite) as { invite?: unknown } | null)?.invite;
  return typeof secret === "string" ? toInfo(open(inviteKeys(secret).key, ask.blob)) : null;
}

/** The team as this phone can read it; null if the key isn't sealed to it. */
export function readStanding(saved: SavedStanding, answer: Loaded): StandingTeam | null {
  const code = normaliseCode(String((openBox(saved, answer.key) as { code?: unknown } | null)?.code ?? ""));
  if (!code) return null;
  const { teamId, key } = teamKeys(code);
  if (teamId !== answer.teamId) return null;
  const name = (open(key, answer.name) as { name?: unknown } | null)?.name;
  return {
    code,
    name: typeof name === "string" && name ? name.slice(0, MAX_NAME) : saved.name || "Your team",
    rev: answer.rev,
    admin: answer.admin,
    members: answer.members.map((m) => ({
      memberId: m.memberId,
      callsign: toInfo(open(key, m.info))?.cs ?? "Unknown",
      admin: m.admin,
      me: m.memberId === saved.memberId,
    })),
    asks: answer.asks.map((a) => ({ memberId: a.memberId, callsign: askInfo(key, a)?.cs ?? null })),
  };
}

/** Letting someone in: the team's key, sealed to their phone. Null if they're not waiting, or can't be read. */
export function approval(code: string, answer: Loaded, memberId: string, random: RandomBytes) {
  const { teamId, key } = teamKeys(code);
  const ask = answer.asks.find((a) => a.memberId === memberId);
  const info = ask && teamId === answer.teamId ? askInfo(key, ask) : null;
  if (!info) return null;
  return { teamId, key: sealTo(info.pub, { v: 1, code }, random), info: sealInfo(key, info, random) };
}

/** This phone's own callsign, sealed for the team. */
export const myInfo = (saved: SavedStanding, code: string, callsign: string, random: RandomBytes) => ({
  teamId: teamKeys(code).teamId,
  info: sealInfo(teamKeys(code).key, { cs: callsign, pub: saved.pub }, random),
});

/**
 * Removing someone: a new team key, sealed to each phone that stays. One whose
 * details can't be read can't be given it, so nothing is done and they're
 * named instead (`unreadable`): remove them first.
 */
export function removal(code: string, earlier: readonly string[], answer: Loaded, memberId: string, name: string, random: RandomBytes) {
  const old = teamKeys(code).key;
  const next = newCodeFor(code, earlier, random);
  const { key } = teamKeys(next.code);
  const keys: NewMemberKey[] = [];
  let unreadable = 0;
  for (const m of answer.members) {
    if (m.memberId === memberId) continue;
    const info = toInfo(open(old, m.info));
    if (!info) {
      unreadable++;
      continue;
    }
    keys.push({ memberId: m.memberId, key: sealTo(info.pub, { v: 1, code: next.code }, random), info: sealInfo(key, info, random) });
  }
  return {
    unreadable,
    code: next.code,
    body: {
      teamId: next.to,
      name: seal(key, { v: 1, name }, random),
      keys,
      sealedCode: next.sealedCode,
      before: next.before,
      ...(answer.doors?.key ? { doorKey: resealMapKey(code, next.code, answer.doors.key, random) } : {}),
    },
  };
}

// ---- Signing off by itself ----

/** Signed on this long in a permanent team, the phone signs off, so a forgotten one doesn't show the drive home. */
export const SIGN_OFF_AFTER_MS = 12 * 3600_000;
/** Said this long before. */
export const SIGN_OFF_WARN_MS = 15 * 60_000;

/**
 * Whether to sign off now, or say it's coming. Not during an EMER this crew
 * raised or is going to (an EMER lasts an hour at most).
 */
export function signOffDue(s: { signedOnAt: number; now: number; inEmer: boolean }): "no" | "soon" | "now" {
  const on = s.now - s.signedOnAt;
  if (on >= SIGN_OFF_AFTER_MS) return s.inEmer ? "no" : "now";
  return on >= SIGN_OFF_AFTER_MS - SIGN_OFF_WARN_MS ? "soon" : "no";
}
