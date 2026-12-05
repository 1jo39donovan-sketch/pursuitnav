// Plays recorded clips (clips.ts) on the same expo-audio path as the EMER
// beeps. Never delays or blocks a prompt, and never stands in for one it
// didn't finish: a clip that can't start, can't be wound back to its start,
// errors, or runs past its time counts as failed, is stopped, and the
// phone's voice says the prompt instead. On the web (5 Dec 2026: Emma by
// default there too, iPhone Safari included) clips play through Web Audio
// (webClips.ts), woken by the first tap. Until a tap has woken it the voice
// says everything; a web clip that hasn't started within WEB_START_MS
// counts as blocked, and the web app uses the voice from then on.
import { Platform } from "react-native";
import type { AudioPlayer, AudioStatus } from "expo-audio";

import { store } from "../storage/store";
import { clipForText, isRecorded, recordedVoiceOf, type RecordedVoice } from "./clips";

/** Session → Account → Map and voice: "Natural recorded prompts" (on unless turned off). */
export function naturalPromptsOn(): boolean {
  return store.getSetting("naturalPrompts") !== "0";
}
export function setNaturalPrompts(on: boolean) {
  store.setSetting("naturalPrompts", on ? "" : "0");
}

/** Account → Map and voice: Emma (the default, also when nothing is stored) or George. */
export function recordedVoice(): RecordedVoice {
  return recordedVoiceOf(store.getSetting("recordedVoice"));
}
export function setRecordedVoice(voice: RecordedVoice) {
  store.setSetting("recordedVoice", voice === "emma" ? "" : voice);
}

/** A routine clip running longer than this has failed: the queue moves on and the voice says it. */
export const CLIP_MAX_MS = 3000;
/**
 * An EMER clip (a NATO word, digit or shift word, or "needs urgent
 * assistance", the longest at about 1.6 s) not finished this long after it
 * starts playing has stalled: the clips stop and the phone's voice says the
 * EMER at once. Above the longest clip with a clear margin, so a clip that
 * plays normally always counts as finished.
 */
export const EMER_CLIP_MAX_MS = 2500;

/** How an EMER's clips went: all played, one failed or stalled (say it with the voice), or stopped by mute (say nothing). */
export type EmerClipsResult = "played" | "failed" | "cancelled";

/** On the web, how long a clip may take to start before the browser is taken to have blocked it. */
export const WEB_START_MS = 800;
/** On the web: whether the browser blocked a clip (the voice is used from then on). */
let webClipsBlocked = false;
let platformOs: string = Platform.OS;
/** On the web: whether a tap has woken Web Audio, so a clip can play. */
let webAudioAwake = (): boolean => webClipsModule()?.webAudioRunning() ?? false;
/** For tests: the platform, and whether Web Audio is awake. */
export function setPlatformForTests(os: string | null, awake = true) {
  platformOs = os ?? Platform.OS;
  webClipsBlocked = false;
  webAudioAwake = os ? () => awake : () => webClipsModule()?.webAudioRunning() ?? false;
}
/** The web's Web Audio player, loaded only in the web app. */
function webClipsModule(): typeof import("./webClips") | null {
  if (platformOs !== "web") return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("./webClips") as typeof import("./webClips");
}

/** The audio module, loaded only when a clip is played (so nothing else, nor the tests, loads audio). */
type AudioModule = Pick<typeof import("expo-audio"), "createAudioPlayer" | "setAudioModeAsync">;
let audio: AudioModule | null = null;
/** Tests gave a stand-in audio module: the clips play through it, the web included. */
let audioFaked = false;
function audioModule(): AudioModule {
  // On the web, Web Audio: iPhone Safari blocks <audio> started without a tap.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  audio ??= (webClipsModule()?.webAudio as unknown as AudioModule) ?? (require("expo-audio") as AudioModule);
  return audio;
}
/** The clips' files per voice, loaded the same way. */
let files: Record<RecordedVoice, Record<string, number>> | null = null;
function clipFiles(): Record<RecordedVoice, Record<string, number>> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  files ??= (require("./clipFiles") as typeof import("./clipFiles")).CLIP_FILES;
  return files;
}

const players = new Map<string, AudioPlayer>();
/** Clips playing now, so they can be stopped (mute, navigation ending, an urgent prompt, an EMER). */
const playing = new Set<{ stop: (cancelled: boolean) => void }>();

/** For tests: stand-ins for the audio module and the clips' files. */
export function setAudioForTests(
  module: AudioModule | null,
  clipSources: Record<RecordedVoice, Record<string, number>> | null,
) {
  audio = module;
  audioFaked = module != null;
  files = clipSources;
  players.clear();
  playing.clear();
  webClipsBlocked = false;
}

function playerFor(key: string, voice: RecordedVoice): AudioPlayer | null {
  try {
    const id = `${voice}/${key}`;
    let p = players.get(id);
    if (!p) {
      const source = clipFiles()[voice]?.[key];
      if (source == null) return null;
      p = audioModule().createAudioPlayer(source);
      players.set(id, p);
    }
    return p;
  } catch {
    return null;
  }
}

/**
 * Stops every clip playing now. None reports done or failed afterwards; an
 * EMER's clips report "cancelled" so the EMER ends quietly (it was muted).
 */
export function stopClips() {
  for (const c of [...playing]) c.stop(true);
  playing.clear();
}

/**
 * Plays one clip from its start. `onEnd(true)` once it finishes; `onEnd(false)`
 * if it can't be wound back to its start, can't play, errors, or isn't done
 * within `maxMs` of starting to play. Called at most once. Stopped by
 * stopClips(): `onCancel` if given, else nothing.
 */
function playClip(
  key: string,
  voice: RecordedVoice,
  maxMs: number,
  onEnd: (ok: boolean) => void,
  onCancel?: () => void,
  /** If given: not started within this long counts as failed, and `onNoStart` is told. */
  start?: { ms: number; onNoStart: () => void },
): boolean {
  const p = playerFor(key, voice);
  if (!p) return false;
  let over = false;
  let sub: { remove: () => void } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  let started = false;
  const entry = {
    stop: (cancelled: boolean) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      clearTimeout(startTimer);
      sub?.remove();
      playing.delete(entry);
      try {
        p.pause();
      } catch {
        // Already stopped.
      }
      if (cancelled) onCancel?.();
    },
  };
  const end = (ok: boolean) => {
    if (over) return;
    entry.stop(false);
    onEnd(ok);
  };
  playing.add(entry);
  // Until it's wound back and playing, a stuck seek still can't hold things up.
  timer = setTimeout(() => end(false), maxMs);
  try {
    sub = p.addListener("playbackStatusUpdate", (s: AudioStatus) => {
      if (s.playing || s.didJustFinish) started = true;
      if (s.didJustFinish) end(true);
    });
  } catch {
    entry.stop(false);
    return false;
  }
  // Wound back to the start first: a letter used twice in a callsign must
  // play from its beginning. A failed seek is a failed start.
  p.seekTo(0).then(
    () => {
      if (over) return;
      try {
        p.play();
        // The time limit runs from when it actually starts playing.
        clearTimeout(timer);
        timer = setTimeout(() => end(false), maxMs);
        if (start)
          startTimer = setTimeout(() => {
            if (started || over) return;
            start.onNoStart();
            end(false);
          }, start.ms);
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
  if (!naturalPromptsOn()) return false;
  const web = platformOs === "web";
  if (web && (webClipsBlocked || !webAudioAwake())) return false;
  const voice = recordedVoice();
  const key = clipForText(text, voice);
  if (!key) return false;
  try {
    // Routine prompts follow the phone's silent switch; only EMER plays on silent.
    void audioModule().setAudioModeAsync({ playsInSilentMode: false });
  } catch {
    return false;
  }
  return playClip(
    key,
    voice,
    CLIP_MAX_MS,
    (ok) => (ok ? done() : failed()),
    undefined,
    web ? { ms: WEB_START_MS, onNoStart: () => (webClipsBlocked = true) } : undefined,
  );
}

/**
 * A routine prompt stitched from the recorded voice's phrases ("In 200
 * yards" + "turn right"), when every one is recorded and the clips are on.
 * True: under way; `done` once the last finishes, or `failed` if one won't
 * play (they stop: say the full prompt with the phone's voice). False: say
 * it with the voice now (or as a single recorded phrase).
 */
export function playPromptClips(keys: readonly string[], done: () => void, failed: () => void): boolean {
  if (!naturalPromptsOn() || !keys.length) return false;
  const web = platformOs === "web";
  if (web && (webClipsBlocked || !webAudioAwake())) return false;
  const voice = recordedVoice();
  if (!keys.every((k) => isRecorded(k, voice))) return false;
  const sources = keys.map((k) => clipFiles()[voice]?.[k]);
  if (sources.some((s) => s == null)) return false;
  const webModule = audioFaked ? null : webClipsModule();
  if (webModule) {
    // Back to back as one sentence.
    void webModule.webAudio.setAudioModeAsync({ playsInSilentMode: false });
    const seq = webModule.playSequence(sources as number[], CLIP_MAX_MS);
    const entry = { stop: (cancelled: boolean) => (cancelled ? seq.stop() : undefined) };
    playing.add(entry);
    void seq.done.then((r) => {
      playing.delete(entry);
      if (r === "played") done();
      else if (r === "failed") failed();
    });
    return true;
  }
  try {
    // Routine prompts follow the phone's silent switch; only EMER plays on silent.
    void audioModule().setAudioModeAsync({ playsInSilentMode: false });
  } catch {
    return false;
  }
  for (const k of keys) playerFor(k, voice);
  let i = 0;
  let stopped = false;
  const step = (): boolean =>
    playClip(
      keys[i]!,
      voice,
      CLIP_MAX_MS,
      (ok) => {
        if (stopped) return;
        if (!ok) {
          stopped = true;
          failed();
          return;
        }
        i++;
        if (i >= keys.length) done();
        else if (!step()) {
          stopped = true;
          failed();
        }
      },
      () => {
        stopped = true;
      },
    );
  return step();
}

/**
 * Starts loading clips now, so they play without a wait later: an EMER's
 * callsign is loaded while its beeps play.
 */
export function prepareClips(keys: readonly string[], voice: RecordedVoice = recordedVoice()) {
  if (!naturalPromptsOn()) return;
  const web = webClipsModule();
  if (web) {
    const sources = keys.map((k) => clipFiles()[voice]?.[k]).filter((s): s is number => s != null);
    web.preloadWeb(sources);
    return;
  }
  for (const k of keys) playerFor(k, voice);
}

/**
 * Plays an EMER's clips one after another (its callsign, then the phrase), on
 * silent too. "failed" as soon as one fails to start or stalls past
 * EMER_CLIP_MAX_MS (the rest aren't played): say the EMER with the voice.
 * "cancelled" if stopClips() stops it (mute, navigation ending): say nothing.
 */
export async function playEmerClips(
  keys: readonly string[],
  voice: RecordedVoice = recordedVoice(),
): Promise<EmerClipsResult> {
  if (!naturalPromptsOn() || !keys.length) return "failed";
  // The web app before any tap: no clip can play, so the voice says it at once.
  if (platformOs === "web" && !webAudioAwake()) return "failed";
  // The web app: the words scheduled back to back as one sentence (5 Dec: "too slow").
  const web = audioFaked ? null : webClipsModule();
  if (web) {
    const sources = keys.map((k) => clipFiles()[voice]?.[k]);
    if (sources.some((s) => s == null)) return "failed";
    void web.webAudio.setAudioModeAsync({ playsInSilentMode: true });
    const seq = web.playSequence(sources as number[], EMER_CLIP_MAX_MS);
    const entry = { stop: (cancelled: boolean) => (cancelled ? seq.stop() : undefined) };
    playing.add(entry);
    const result = await seq.done;
    playing.delete(entry);
    return result;
  }
  try {
    await audioModule().setAudioModeAsync({ playsInSilentMode: true });
  } catch {
    return "failed";
  }
  for (const key of keys) {
    const result = await new Promise<EmerClipsResult>((resolve) => {
      const started = playClip(
        key,
        voice,
        EMER_CLIP_MAX_MS,
        (ok) => resolve(ok ? "played" : "failed"),
        () => resolve("cancelled"),
      );
      if (!started) resolve("failed");
    });
    if (result !== "played") return result;
  }
  return "played";
}

/**
 * The sample in Account → Map and voice: the chosen recorded voice saying two
 * routine phrases, so the crew hear the voice the app will use. Played after
 * a tap, so it works on the web app too. False if it couldn't play.
 */
export async function playVoiceSample(keys: readonly string[], voice: RecordedVoice): Promise<boolean> {
  stopClips();
  try {
    await audioModule().setAudioModeAsync({ playsInSilentMode: false });
  } catch {
    return false;
  }
  for (const key of keys) {
    const ok = await new Promise<boolean>((resolve) => {
      if (!playClip(key, voice, CLIP_MAX_MS, resolve, () => resolve(false))) resolve(false);
    });
    if (!ok) return false;
  }
  return true;
}

// The web app: the first tap anywhere wakes Web Audio and loads the chosen voice's clips.
webClipsModule()?.wakeOnTap(() => Object.values(clipFiles()[recordedVoice()] ?? {}));
