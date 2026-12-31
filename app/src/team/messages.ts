// Team messages: an office colleague (or anyone in the team) sends a place to
// go, a caution, or a short note to one callsign or the whole team. Sealed on
// the sender's phone with the team key, like positions; the server can't read
// them, keeps them (in memory, with a saved copy for restarts) and deletes them after 12 hours at most.
// Everyone holding the team code can read a team message: "to" only decides
// whose screen it pops up on. Pure, so it can be tested.
import { spokenCallsign } from "../navigation/callsign";
import { teamMessageClips } from "../navigation/teamClips";


export type MessageKind = "go" | "caution" | "note";

export const MESSAGE_KINDS: { id: MessageKind; label: string; needsPlace: boolean }[] = [
  { id: "go", label: "Go here", needsPlace: true },
  { id: "caution", label: "Caution here", needsPlace: true },
  { id: "note", label: "Note", needsPlace: false },
];

/**
 * What a caution is about, so it reads the same on every phone and can be
 * picked out at a glance (and matches the warning types planned for the
 * address safety layer). Optional: a caution can still be free text alone.
 */
export type CautionTag = "weapons" | "violence" | "dog" | "occupant" | "hazard";
export const CAUTION_TAGS: { id: CautionTag; label: string }[] = [
  { id: "weapons", label: "Weapons" },
  { id: "violence", label: "Violence" },
  { id: "dog", label: "Dangerous dog" },
  { id: "occupant", label: "Risk to occupant" },
  { id: "hazard", label: "Hazard" },
];
export const cautionTagLabel = (t: CautionTag | undefined) => CAUTION_TAGS.find((c) => c.id === t)?.label;

/** A "Received" from a crew for a Go here or Caution: sealed like a message, never shown as one. */
export const ACK_KIND = "ack";
/** A Go here or Caution to one callsign not confirmed within this is flagged to the sender. */
export const ACK_DUE_MS = 2 * 60_000;
/** Within this of a caution, it's shown with a route to there (before setting off). */
export const CAUTION_AT_DESTINATION_M = 100;

/** How long a message is kept: the most the server allows. */
export const MESSAGE_KEEP_MS = 12 * 3600_000;
/** Longest note. */
export const MAX_TEXT = 280;
/** A caution is said again when the crew comes within this of it. */
export const CAUTION_NEAR_M = 150;

export interface MessagePlace {
  lat: number;
  lng: number;
  label: string;
}

/** What's sealed. */
export interface MessageBody {
  v: 1;
  kind: MessageKind;
  /** Sender's callsign (or own name, on none). */
  cs: string;
  /** Sender's own name, in a permanent team. */
  n?: string;
  /** Who it's for: a member ID, or null for everyone. */
  to: string | null;
  /** The rest of a crew, when it's for a whole callsign: everyone on it as it was sent. */
  also?: string[];
  /** Their callsign, to show the sender who it went to. */
  toCs?: string;
  text: string;
  place?: MessagePlace;
  /** What a caution is about (cautions only). */
  tag?: CautionTag;
  /** The sender's request ID for this send, so the sender can see it arrived after a timeout. */
  rid?: string;
}

/** A crew's "Received" for a message. */
export interface Ack {
  /** The message it confirms. */
  ref: string;
  /** Member who confirmed, and their callsign. */
  from: string;
  cs: string;
  at: number;
}

export interface TeamMessage extends MessageBody {
  id: string;
  from: string;
  /** Server times, ms since 1970. */
  at: number;
  expiresAt: number;
  /** Sent from this phone. */
  mine: boolean;
}

export interface SealedMessage {
  id: string;
  from: string;
  blob: string;
  at: number;
  expiresAt: number;
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/**
 * A message as this phone shows it, or null when it can't be read, has run
 * out, or is for someone else (it was sent to another callsign).
 */
export function toMessage(m: SealedMessage, raw: unknown, me: string, now: number): TeamMessage | null {
  const b = raw as Partial<MessageBody> | null;
  if (!b || b.v !== 1 || !MESSAGE_KINDS.some((k) => k.id === b.kind) || m.expiresAt <= now) return null;
  const mine = m.from === me;
  const also = Array.isArray(b.also) ? b.also.filter((x): x is string => typeof x === "string").slice(0, 50) : [];
  if (!mine && b.to != null && b.to !== me && !also.includes(me)) return null;
  const p = b.place;
  const place =
    p && finite(p.lat) && finite(p.lng) ? { lat: p.lat, lng: p.lng, label: String(p.label ?? "").slice(0, 120) } : undefined;
  if (MESSAGE_KINDS.find((k) => k.id === b.kind)!.needsPlace && !place) return null;
  return {
    v: 1,
    kind: b.kind!,
    cs: String(b.cs ?? "").slice(0, 20) || "No callsign",
    ...(typeof b.n === "string" && b.n ? { n: b.n.slice(0, 20) } : {}),
    to: typeof b.to === "string" ? b.to : null,
    ...(typeof b.to === "string" && also.length ? { also } : {}),
    toCs: typeof b.toCs === "string" ? b.toCs.slice(0, 20) : undefined,
    text: String(b.text ?? "").slice(0, MAX_TEXT),
    place,
    ...(b.kind === "caution" && CAUTION_TAGS.some((t) => t.id === b.tag) ? { tag: b.tag } : {}),
    ...(typeof b.rid === "string" ? { rid: b.rid.slice(0, 64) } : {}),
    id: m.id,
    from: m.from,
    at: m.at,
    expiresAt: m.expiresAt,
    mine,
  };
}

/** Who a colleague's message is for, as they see it: "to you", or "to NI-31" for their whole crew. */
export const toText = (m: TeamMessage) => (!m.to ? "" : m.also && m.toCs ? `to ${m.toCs}` : "to you");

/** A "Received", or null when it isn't one (or can't be read). */
export function toAck(m: SealedMessage, raw: unknown, now: number): Ack | null {
  const b = raw as { v?: unknown; kind?: unknown; ref?: unknown; cs?: unknown } | null;
  if (!b || b.v !== 1 || b.kind !== ACK_KIND || typeof b.ref !== "string" || m.expiresAt <= now) return null;
  return { ref: b.ref.slice(0, 64), from: m.from, cs: String(b.cs ?? "").slice(0, 20) || "No callsign", at: m.at };
}

/** Whether a message asks the crew to confirm it: a Go here or a Caution. */
export const wantsAck = (m: TeamMessage) => m.kind === "go" || m.kind === "caution";

/**
 * For the sender: who has confirmed one of their messages, and whether a
 * message to one callsign has gone unconfirmed too long.
 */
export function ackState(
  m: TeamMessage,
  acks: readonly Ack[],
  now: number,
): { confirmedBy: string[]; overdue: boolean } | null {
  if (!m.mine || !wantsAck(m)) return null;
  const mineAcks = acks.filter((a) => a.ref === m.id);
  const confirmedBy = [...new Set(mineAcks.map((a) => a.cs))];
  const confirmed = m.to ? mineAcks.some((a) => a.from === m.to || m.also?.includes(a.from)) : confirmedBy.length > 0;
  return { confirmedBy, overdue: !!m.to && !confirmed && now - m.at > ACK_DUE_MS };
}

/** Whether this phone has already confirmed a message. */
export const ackedByMe = (m: TeamMessage, acks: readonly Ack[], me: string) =>
  acks.some((a) => a.ref === m.id && a.from === me);

/** Colleagues' cautions within CAUTION_AT_DESTINATION_M of a destination, newest first. */
export function cautionsAt(messages: readonly TeamMessage[], point: { lat: number; lng: number }): TeamMessage[] {
  return messages
    .filter((m) => m.kind === "caution" && m.place && metres(point, m.place) <= CAUTION_AT_DESTINATION_M)
    .sort((a, b) => b.at - a.at);
}

/** One line for a caution: "Weapons. Rear door, two males" or the note alone. */
export function cautionLine(m: TeamMessage): string {
  const tag = cautionTagLabel(m.tag);
  const text = m.text.trim();
  return [tag, text].filter(Boolean).join(". ") || m.place?.label || "Caution";
}

/** Up to this many cautions at a destination are simply listed; more get a count and types first. */
export const CAUTIONS_WITHOUT_SCROLL = 3;

/** Every type among these cautions, so none goes unseen in a long list: "Weapons, Dangerous dog ×2, 1 other". */
export function cautionTypes(cautions: readonly TeamMessage[]): string {
  const count = (tag: CautionTag | undefined) => cautions.filter((m) => m.tag === tag).length;
  const typed = CAUTION_TAGS.filter((t) => count(t.id) > 0).map((t) => (count(t.id) > 1 ? `${t.label} ×${count(t.id)}` : t.label));
  const other = count(undefined);
  return [...typed, ...(other ? [`${other} other`] : [])].join(", ");
}

/** What's spoken when a message arrives: short, never the whole note at length. */
export function spokenArrival(m: TeamMessage): string {
  const tag = cautionTagLabel(m.tag);
  const what = m.kind === "go" ? "Go to" : m.kind === "caution" ? (tag ? `Caution, ${tag.toLowerCase()}, at` : "Caution at") : "Note";
  const where = m.place ? ` ${m.place.label}` : "";
  const note = m.text ? `${m.kind === "note" ? ": " : ". "}${m.text.slice(0, 120)}` : "";
  return `Team message from ${spokenCallsign(m.cs)}. ${what}${where}${note}`.replace(/\s+/g, " ").trim();
}

/** The same message in the recorded voice: "Team message from" + callsign + what it is, details on screen. */
export function spokenArrivalClips(m: TeamMessage): string[] | null {
  return teamMessageClips(m.kind, m.cs);
}

function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = (b.lat - a.lat) * 111_320;
  const dLng = (b.lng - a.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

/** Cautions from colleagues within CAUTION_NEAR_M of here. */
export function cautionsNear(messages: readonly TeamMessage[], here: { lat: number; lng: number }): TeamMessage[] {
  return messages.filter((m) => m.kind === "caution" && !m.mine && m.place && metres(here, m.place) <= CAUTION_NEAR_M);
}
