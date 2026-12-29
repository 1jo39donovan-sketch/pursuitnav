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
