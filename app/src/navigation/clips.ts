// Recorded clips: short fixed phrases with no road names or addresses, in
// BlueRoute's recorded voices: Emma (the default) or George. Played instead
// of the phone's voice where a prompt matches one exactly, and for an EMER's
// callsign (NATO words, digits and shift words) and "needs urgent
// assistance". Files: assets/sounds/clips (Emma) and assets/sounds/clips/george
// (George), same names; see the README there. Pure, so it can be tested.
import { CALLSIGN_CLIP_KEYS, callsignParts } from "./callsign";
import { DIRECTION_CLIP_KEYS } from "./directionClips";
import { RECORDED_CLIPS } from "./clipsRecorded";

/** The recorded voices. Emma unless the crew chooses George. */
export type RecordedVoice = "emma" | "george";
export const RECORDED_VOICES: readonly { id: RecordedVoice; name: string }[] = [
  { id: "emma", name: "Emma" },
  { id: "george", name: "George" },
];
export const DEFAULT_RECORDED_VOICE: RecordedVoice = "emma";

/** A stored choice as a voice: anything unknown or missing is Emma. */
export function recordedVoiceOf(stored: string | null | undefined): RecordedVoice {
  return stored === "george" ? "george" : DEFAULT_RECORDED_VOICE;
}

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

/** The single-letter and digit clips from the first set. Kept, but never used for a callsign (they run together). */
const LETTER_CLIPS = "abcdefghijklmnopqrstuvwxyz".split("").map((c) => `letter-${c}`);
const DIGIT_CLIPS = "0123456789".split("").map((d) => `digit-${d}`);

/** Every clip the app knows, one file per voice: <key>.m4a. */
export const CLIP_KEYS: readonly string[] = [
  EMER_PHRASE_CLIP,
  ...Object.values(PHRASE_CLIPS),
  ...CALLSIGN_CLIP_KEYS,
  ...LETTER_CLIPS,
  ...DIGIT_CLIPS,
  // Directions stitched from phrases (5 Dec 2026), placeholders until recorded.
  ...DIRECTION_CLIP_KEYS,
];

/** The played-in-the-app sample: two routine phrases. */
export const SAMPLE_CLIPS: readonly string[] = ["turn-left-now", "you-have-arrived"];

/** Whether a clip has a real recording in this voice (not a silent placeholder). */
export function isRecorded(
  key: string,
  voice: RecordedVoice = DEFAULT_RECORDED_VOICE,
  recorded: Record<RecordedVoice, readonly string[]> = RECORDED_CLIPS,
): boolean {
  return recorded[voice].includes(key);
}

/** The clip for a prompt said exactly as a recording has it, or null. */
export function clipForText(
  text: string,
  voice: RecordedVoice = DEFAULT_RECORDED_VOICE,
  recorded: Record<RecordedVoice, readonly string[]> = RECORDED_CLIPS,
): string | null {
  const key = PHRASE_CLIPS[text.trim()];
  return key && isRecorded(key, voice, recorded) ? key : null;
}

/**
 * The clips for an EMER: the callsign as NATO words, digits and a shift word
 * ("Charlie November two one Earlies"), then "needs urgent assistance".
 * Null when the callsign has nothing to say or any clip isn't recorded in
 * this voice: the phone's voice then says the same sentence.
 */
export function emerClips(
  callsign: string,
  voice: RecordedVoice = DEFAULT_RECORDED_VOICE,
  recorded: Record<RecordedVoice, readonly string[]> = RECORDED_CLIPS,
): string[] | null {
  const { clips } = callsignParts(callsign);
  if (!clips.length) return null;
  const all = [...clips, EMER_PHRASE_CLIP];
  return all.every((k) => isRecorded(k, voice, recorded)) ? all : null;
}
