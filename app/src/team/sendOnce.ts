// Sending a team action exactly once, and saying truthfully what happened
// (stress test, 4 Dec: five EMER holds that each said "try again" made five
// live EMERs; a note and an End search said "try again" but had worked).
// Every action carries a request ID made once for it; the server stores an
// action once however often it's posted. After no answer, this checks
// whether it arrived before saying anything. Pure, so it can be tested.
import { TeamError } from "../api/teams";

/** A request ID for one action: a retry of the same action reuses it. */
export function newRequestId(random: () => number = Math.random): string {
  return `r${Date.now().toString(36)}-${Math.floor(random() * 2 ** 40).toString(36)}`.slice(0, 40);
}

export type SendOutcome = "sent" | "unconfirmed";

/**
 * Posts once; if no answer came, checks whether it arrived; if not, posts
 * again with the same request ID (safe: stored once) and checks again.
 * "sent": it's there. "unconfirmed": still no answer either way: keep
 * checking in the background. A real refusal (not in the team, team ended,
 * a server error with an answer) is thrown.
 */
export async function sendOnce(post: () => Promise<void>, arrived: () => Promise<boolean>): Promise<SendOutcome> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await post();
      return "sent";
    } catch (err) {
      if (!(err instanceof TeamError && err.unsure)) throw err;
    }
    try {
      if (await arrived()) return "sent";
    } catch {
      // Couldn't check either: try once more, then report it unconfirmed.
    }
  }
  return "unconfirmed";
}

/** An action not yet confirmed: posted again after each team check until it shows up or `until` passes. */
export interface PendingAction {
  ok: string;
  failed: string;
  post: () => Promise<void>;
  until: number;
  /** Its own send is still running: that says how it went, not the time limit. */
  sending?: boolean;
  /** It has shown up in the team, and the crew has been told. */
  confirmed?: boolean;
  /** Tells whoever sent it how it ended (UnconfirmedError.outcome). */
  ended?: (arrived: boolean) => void;
}

/** Not confirmed yet, and still being tried: `outcome` says whether it got there in the end. */
export class UnconfirmedError extends TeamError {
  constructor(readonly outcome: Promise<boolean>) {
    super(UNCONFIRMED, true);
  }
}

/**
 * After each team check: actions that have shown up are confirmed, ones past
 * their time are reported as not confirmed, and the rest are posted again.
 * One whose own send is still running is never reported as failed: after two
 * minutes locked with no positions, unlocking said "EMER not confirmed" and
 * then "EMER sent" (PM's re-check of #221, 29 Dec 2026).
 */
export function settlePending(
  pending: Map<string, PendingAction>,
  seen: ReadonlySet<string>,
  notice: (id: string, text: string) => void,
  now: number = Date.now(),
): void {
  for (const [rid, p] of pending) {
    if (seen.has(rid)) {
      pending.delete(rid);
      p.confirmed = true;
      notice(`ok:${rid}`, p.ok);
      p.ended?.(true);
    } else if (now <= p.until) void p.post().catch(() => {});
    else if (!p.sending) {
      pending.delete(rid);
      notice(`failed:${rid}`, p.failed);
      p.ended?.(false);
    }
  }
}

/** How long an unconfirmed action is kept and posted again. */
export const PENDING_MS = 120_000;

/**
 * Sends an action, keeping it for posting again while it's unconfirmed.
 * `urgent` (an EMER, an area search): kept from the moment it's first posted,
 * so a first request that hangs, as one can on a locked phone, doesn't stop
 * the team checks posting it again meanwhile (stored once, whatever).
 */
export async function deliverOnce(
  pending: Map<string, PendingAction>,
  rid: string,
  words: { ok: string; failed: string },
  post: () => Promise<void>,
  arrived: () => Promise<boolean>,
  urgent = false,
  now: () => number = Date.now,
): Promise<void> {
  const entry: PendingAction = { ...words, post, until: now() + PENDING_MS, sending: urgent };
  if (urgent) pending.set(rid, entry);
  let outcome: SendOutcome;
  try {
    outcome = await sendOnce(post, arrived);
  } catch (err) {
    // Posted again meanwhile and already there: it went, whatever this answer says.
    if (entry.confirmed) return;
    pending.delete(rid);
    throw err;
  }
  // Or a team check found it there meanwhile.
  if (outcome === "sent" || entry.confirmed) {
    pending.delete(rid);
    return;
  }
  // Urgent ones are there already: their time limit counts from here on.
  const ended = new Promise<boolean>((done) => (entry.ended = done));
  if (urgent) entry.sending = false;
  else pending.set(rid, { ...entry, until: now() + PENDING_MS });
  throw new UnconfirmedError(ended);
}

/**
 * Sends an EMER or area search at once, with the position and what the phone
 * knows by itself, and its address after it as an update. It never waits for
 * the address: on a locked phone with no positions coming, nothing would end
 * that wait, and the EMER stayed unsent (review of #221, 29 Dec 2026). Any
 * failure of the address is ignored: the position has gone.
 */
export function sendThenAddress(
  send: () => Promise<void>,
  lookUp: () => Promise<string | null>,
  sendAddress: (address: string) => Promise<void>,
): Promise<void> {
  const sent = send();
  void (async () => {
    const address = await lookUp();
    if (!address) return;
    // After the EMER itself, unless that was refused (nothing to update).
    await sent.catch((err: unknown) => {
      if (!(err instanceof TeamError && err.unsure)) throw err;
    });
    // Once more if the first try fails (stored once, whatever).
    await sendAddress(address).catch(() => sendAddress(address));
  })().catch(() => {});
  return sent;
}

/**
 * What the crew is told when an action from an alert (which closes as it's
 * tapped) didn't go (finding 14): unconfirmed ones are still being tried, and
 * their outcome follows; a refusal says why, and where to try again.
 */
export function failedText(what: string, err: unknown, again: string): string {
  if (err instanceof TeamError && err.unsure) return `${what}: couldn't confirm yet, checking again.`;
  const why = err instanceof Error && err.message ? ` ${err.message}` : "";
  return `${what} not sent.${why} ${again}`.trim();
}

/** What the crew is told while an action is unconfirmed. */
export const UNCONFIRMED = "Couldn't confirm: checking again.";
/** An EMER never confirmed, and no longer being tried. */
export const EMER_UNCONFIRMED = "EMER not confirmed: send it again";
