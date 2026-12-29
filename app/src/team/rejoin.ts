// What a phone does when the server says it has no such team (H3, stress
// test 4 Dec). The server keeps teams in memory only, so a restart (each
// deploy) forgets them all. A phone that was in the team, with time left,
// remakes it with the original end time, so the team carries on with the
// same end time on every phone. After a few failed tries it says so, with a
// retry, instead of a silent "Team: Off". Pure, so it can be tested.
import type { TeamStatus } from "./TeamProvider";

/** Tries at remaking the team before saying it couldn't rejoin. */
export const REJOIN_TRIES = 3;

export function noTeamAnswer(s: {
  /** This phone has seen the team live before (kept across reloads). */
  seen: boolean;
  starter: boolean;
  /** When the team is due to end, as this phone was told; null if never told. */
  endsAt: number | null;
  now: number;
  /** Tries so far, counting this one. */
  tries: number;
  hasFix: boolean;
}): { status: TeamStatus; remake: boolean } {
  if ((s.seen || s.starter) && (s.endsAt ?? 0) > s.now) {
    return { status: s.tries > REJOIN_TRIES ? "ended" : "connecting", remake: true };
  }
  // A new team is made with the starter's first position.
  if (s.starter) return { status: s.hasFix ? "ended" : "connecting", remake: false };
  // Never seen: the code may be wrong, or the starter hasn't shared yet.
  return { status: s.seen ? "ended" : "notfound", remake: false };
}

/** Said when the phone couldn't get back into its team. */
export const COULDNT_REJOIN = "Couldn't rejoin your team: tap to retry.";
