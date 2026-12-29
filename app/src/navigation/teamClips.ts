// Team messages in the recorded voice (Josh, 5 Dec 2026), like directions:
// "Team message from" + the sender's callsign in NATO words + what it is,
// with the details on screen. Typed text (an address, a note) can't be in a
// recorded voice, so it isn't read out: one voice throughout. Until these
// phrases are recorded, the phone's voice says the full message as before.
import { callsignParts } from "./callsign";

export const TEAM_CLIP_KEYS: readonly string[] = [
  "team-message-from",
  "go-to-the-location-on-your-screen",
  "caution-details-on-your-screen",
  "new-note-on-your-screen",
  "caution-near-here",
];

const WHAT: Record<"go" | "caution" | "note", string> = {
  go: "go-to-the-location-on-your-screen",
  caution: "caution-details-on-your-screen",
  note: "new-note-on-your-screen",
};

/** A team message from `cs`, as phrases; null when the callsign has nothing to say (the voice says it instead). */
export function teamMessageClips(kind: "go" | "caution" | "note", cs: string): string[] | null {
  const { clips } = callsignParts(cs);
  if (!clips.length) return null;
  return ["team-message-from", ...clips, WHAT[kind]];
}

/** A colleague's caution near here. */
export const CAUTION_NEAR_CLIPS: readonly string[] = ["caution-near-here"];
