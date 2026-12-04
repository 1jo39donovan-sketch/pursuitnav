// Plays recorded clips (clips.ts) on the same expo-audio path as the EMER
// beeps. Never delays or blocks a prompt, and never stands in for one it
// didn't finish: a clip that can't start, can't be wound back to its start,
// errors, or runs past its time counts as failed, is stopped, and the
// phone's voice says the prompt instead. On the web, routine prompts always
// use the voice (Safari only lets a page speak straight after a tap, and
// loading a clip first would lose that); EMER clips still play.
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

/** A routine clip running longer than this has failed: the queue moves on and the voice says it. */
export const CLIP_MAX_MS = 3000;
/**
 * An EMER clip (one letter or digit, or "needs urgent assistance") not
 * finished in this has failed: the clips stop and the phone's voice says the
 * EMER at once. Short, so a stuck player can't hold an EMER up.
 */
export const EMER_CLIP_MAX_MS = 1500;

/** The audio module, loaded only when a clip is played (so nothing else, nor the tests, loads audio). */
type AudioModule = Pick<typeof import("expo-audio"), "createAudioPlayer" | "setAudioModeAsync">;
let audio: AudioModule | null = null;
function audioModule(): AudioModule {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  audio ??= require("expo-audio") as AudioModule;
  return audio;
}
/** The clips' files, loaded the same way. */
let files: Record<string, number> | null = null;
function clipFiles(): Record<string, number> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  files ??= (require("./clipFiles") as typeof import("./clipFiles")).CLIP_FILES;
  return files;
}

const players = new Map<string, AudioPlayer>();
/** Clips playing now, so they can be stopped (mute, navigation ending, an urgent prompt, an EMER). */
const playing = new Set<{ stop: () => void }>();

/** For tests: stand-ins for the audio module and the clips' files. */
export function setAudioForTests(module: AudioModule | null, clipSources: Record<string, number> | null) {
  audio = module;
  files = clipSources;
  players.clear();
  playing.clear();
}

function playerFor(key: string): AudioPlayer | null {
  try {
    let p = players.get(key);
    if (!p) {
      const source = clipFiles()[key];
      if (source == null) return null;
      p = audioModule().createAudioPlayer(source);
      players.set(key, p);
    }
    return p;
  } catch {
    return null;
  }
}

/** Stops every clip playing now. Their callbacks are dropped: none reports done or failed afterwards. */
export function stopClips() {
  for (const c of [...playing]) c.stop();
  playing.clear();
}

/**
 * Plays one clip from its start. `onEnd(true)` once it finishes; `onEnd(false)`
 * if it can't be wound back to its start, can't play, errors, or isn't done
 * within `maxMs`. Called at most once, and never after stopClips().
 */
function playClip(key: string, maxMs: number, onEnd: (ok: boolean) => void): boolean {
  const p = playerFor(key);
  if (!p) return false;
  let over = false;
  let sub: { remove: () => void } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const entry = {
    stop: () => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      sub?.remove();
      playing.delete(entry);
      try {
        p.pause();
      } catch {
        // Already stopped.
      }
    },
  };
  const end = (ok: boolean) => {
    if (over) return;
    entry.stop();
    onEnd(ok);
  };
  playing.add(entry);
  timer = setTimeout(() => end(false), maxMs);
  try {
    sub = p.addListener("playbackStatusUpdate", (s: AudioStatus) => {
      if (s.didJustFinish) end(true);
    });
  } catch {
    entry.stop();
    return false;
  }
  // Wound back to the start first: a letter used twice in a callsign must
  // play from its beginning. A failed seek is a failed start.
  p.seekTo(0).then(
    () => {
      if (over) return;
      try {
        p.play();
      } catch {
        end(false);
      }
    },
    () => end(false),
  );
  return true;
}

/**
 * A routine prompt from a clip, if one is recorded for exactly this text and
 * the clips are on. True: it's under way; `done` follows when it finishes,
 * or `failed` when it doesn't (it's stopped: say it with the phone's voice).
 * False: say it with the voice now.
 */
export function playPromptClip(text: string, done: () => void, failed: () => void): boolean {
  if (Platform.OS === "web" || !naturalPromptsOn()) return false;
  const key = clipForText(text);
  if (!key) return false;
  try {
    // Routine prompts follow the phone's silent switch; only EMER plays on silent.
    void audioModule().setAudioModeAsync({ playsInSilentMode: false });
  } catch {
    return false;
  }
  return playClip(key, CLIP_MAX_MS, (ok) => (ok ? done() : failed()));
}

/**
 * Plays an EMER's clips one after another (its callsign, then the phrase), on
 * silent too. False as soon as one fails to start or to finish within
 * EMER_CLIP_MAX_MS (the rest are stopped): say the EMER with the voice then.
 */
export async function playEmerClips(keys: readonly string[]): Promise<boolean> {
  if (!naturalPromptsOn() || !keys.length) return false;
  try {
    await audioModule().setAudioModeAsync({ playsInSilentMode: true });
  } catch {
    return false;
  }
  for (const key of keys) {
    const ok = await new Promise<boolean>((resolve) => {
      if (!playClip(key, EMER_CLIP_MAX_MS, resolve)) resolve(false);
    });
    if (!ok) {
      stopClips();
      return false;
    }
  }
  return true;
}
