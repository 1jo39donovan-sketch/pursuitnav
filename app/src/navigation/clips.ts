// Recorded clips: short fixed phrases with no road names or addresses, played
// instead of the phone's voice where a prompt matches one exactly. The files
// are in assets/sounds/clips (silent placeholders until real recordings are
// supplied; see assets/sounds/clips/README.md). Pure, so it can be tested.
import { RECORDED_CLIPS } from "./clipsRecorded";

/** Fixed phrases, by the exact prompt text that uses them. */
export const PHRASE_CLIPS: Record<string, string> = {
  "Re-routing.": "rerouting",
  "New route.": "new-route",
  "You have arrived.": "you-have-arrived",
  "It's on the left.": "its-on-the-left",
  "It's on the right.": "its-on-the-right",
  "Voice on.": "voice-on",
  "Turn left now.": "turn-left-now",
  "Turn right now.": "turn-right-now",
  "Keep left now.": "keep-left-now",
  "Keep right now.": "keep-right-now",
  "Make a U-turn now.": "make-a-u-turn-now",
};

export const EMER_PHRASE_CLIP = "needs-urgent-assistance";

const LETTERS = "abcdefghijklmnopqrstuvwxyz".split("");
const DIGITS = "0123456789".split("");

/** Every clip the app knows, one file each: assets/sounds/clips/<key>.m4a. */
export const CLIP_KEYS: readonly string[] = [
  EMER_PHRASE_CLIP,
  ...Object.values(PHRASE_CLIPS),
  ...LETTERS.map((c) => `letter-${c}`),
  ...DIGITS.map((d) => `digit-${d}`),
];

/** The clip for one callsign character, "N" → "letter-n", "4" → "digit-4". */
export function characterClip(c: string): string | null {
  const ch = c.toLowerCase();
  if (/^[a-z]$/.test(ch)) return `letter-${ch}`;
  if (/^\d$/.test(ch)) return `digit-${ch}`;
  return null;
}

/** Whether a clip has a real recording (not a silent placeholder). */
export function isRecorded(key: string, recorded: readonly string[] = RECORDED_CLIPS): boolean {
  return recorded.includes(key);
}

/** The clip for a prompt said exactly as a recording has it, or null. */
export function clipForText(text: string, recorded: readonly string[] = RECORDED_CLIPS): string | null {
  const key = PHRASE_CLIPS[text.trim()];
  return key && isRecorded(key, recorded) ? key : null;
}

/**
 * The clips for an EMER: each callsign character, then "needs urgent
 * assistance". Null when any of them has no recording (the phone's voice
 * then says it all, as before).
 */
export function emerClips(
  characters: readonly string[] | null,
  recorded: readonly string[] = RECORDED_CLIPS,
): string[] | null {
  if (!characters?.length) return null;
  const keys = characters.map(characterClip);
  if (keys.some((k) => !k)) return null;
  const all = [...(keys as string[]), EMER_PHRASE_CLIP];
  return all.every((k) => isRecorded(k, recorded)) ? all : null;
}
