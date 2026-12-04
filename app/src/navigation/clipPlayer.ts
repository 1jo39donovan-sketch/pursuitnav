// Plays recorded clips (clips.ts) on the same expo-audio path as the EMER
// beeps. Never delays or blocks a prompt: if a clip can't start straight
// away, or fails, the phone's voice says it instead. On the web, routine
// prompts always use the voice (Safari only lets a page speak straight after
// a tap, and loading a clip first would lose that); EMER clips still play.
import { Platform } from "react-native";
import type { AudioPlayer, AudioStatus } from "expo-audio";

import { store } from "../storage/store";
import { clipForText } from "./clips";

/** Session → Account → Map and voice: "Natural recorded prompts" (on unless turned off). */
export function naturalPromptsOn(): boolean {
  return store.getSetting("naturalPrompts") !== "0";
}
export function setNaturalPrompts(on: boolean) {
  store.setSetting("naturalPrompts", on ? "" : "0");
}

/** The longest a clip is waited for before carrying on (a stuck player mustn't hold up the next prompt). */
const CLIP_MAX_MS = 3000;

const players = new Map<string, AudioPlayer>();
function playerFor(key: string): AudioPlayer | null {
  try {
    let p = players.get(key);
    if (!p) {
      // Loaded only here, so nothing else in the app (or its tests) loads audio.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { createAudioPlayer } = require("expo-audio") as typeof import("expo-audio");
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { CLIP_FILES } = require("./clipFiles") as typeof import("./clipFiles");
      const source = CLIP_FILES[key];
      if (source == null) return null;
      p = createAudioPlayer(source);
      players.set(key, p);
    }
    return p;
  } catch {
    return null;
  }
}

/** Plays one clip; calls `done` once when it ends (or fails, or takes too long). False if it couldn't start. */
function startClip(key: string, done: () => void): boolean {
  const p = playerFor(key);
  if (!p) return false;
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    sub?.remove();
    done();
  };
  const timer = setTimeout(finish, CLIP_MAX_MS);
  let sub: { remove: () => void } | undefined;
  try {
    sub = p.addListener("playbackStatusUpdate", (s: AudioStatus) => {
      if (s.didJustFinish) finish();
    });
    void p.seekTo(0);
    p.play();
    return true;
  } catch {
    clearTimeout(timer);
    sub?.remove();
    return false;
  }
}

/**
 * A routine prompt from a clip, if one is recorded for exactly this text and
 * the clips are on: starts it at once and returns true, calling `done` when
 * it ends. False: say it with the phone's voice.
 */
export function playPromptClip(text: string, done: () => void): boolean {
  if (Platform.OS === "web" || !naturalPromptsOn()) return false;
  const key = clipForText(text);
  if (!key) return false;
  try {
    // Routine prompts follow the phone's silent switch; only EMER plays on silent.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    void (require("expo-audio") as typeof import("expo-audio")).setAudioModeAsync({ playsInSilentMode: false });
  } catch {
    return false;
  }
  return startClip(key, done);
}

/** Plays clips one after another (an EMER's callsign, then the phrase). False if any fails: say it with the voice. */
export async function playClipSequence(keys: readonly string[], opts: { silentMode: boolean }): Promise<boolean> {
  if (!naturalPromptsOn() || !keys.length) return false;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    await (require("expo-audio") as typeof import("expo-audio")).setAudioModeAsync({
      playsInSilentMode: opts.silentMode,
    });
  } catch {
    return false;
  }
  for (const key of keys) {
    const ok = await new Promise<boolean>((resolve) => {
      if (!startClip(key, () => resolve(true))) resolve(false);
    });
    if (!ok) return false;
  }
  return true;
}
