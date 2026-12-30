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
import type { AudioPlayer, AudioPlaylist, AudioPlaylistStatus, AudioStatus } from "expo-audio";

import { later, timersStopped } from "../location/fixClock";
import { store } from "../storage/store";
import { AAC_PRIMING_SAMPLES, CLIP_MIN_SAMPLES, joinStartsMs, STOP_RAMP_S } from "./clipJoin";
import { CLIP_SAMPLE_RATE, CLIP_SAMPLES } from "./clipLengths";
import type { JoinedClip } from "./joinedClip";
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
type AudioModule = Pick<typeof import("expo-audio"), "createAudioPlayer" | "setAudioModeAsync"> &
  Partial<Pick<typeof import("expo-audio"), "createAudioPlaylist">>;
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

/**
 * How every clip plays in the phone apps: whatever the silent switch or ringer
 * is set to, as the phone's own voice does. On iPhone directions used to
 * follow the switch: with it on, the ones from clips went unheard while those
 * with a road name, said by the phone's voice, played (30 Dec 2026). Muting
 * the voice in BlueRoute stops them. With the screen locked too: Android's
 * "directions on" or "on duty" notice and iPhone's "audio" background mode
 * (app.json) allow it. iPhone couldn't both follow the switch and sound while
 * locked: expo-audio refuses the two together.
 */
const AUDIO_MODE = { playsInSilentMode: true, shouldPlayInBackground: true };

const players = new Map<string, AudioPlayer>();
/** Clips playing now, so they can be stopped (mute, navigation ending, an urgent prompt, an EMER). */
const playing = new Set<{ stop: (cancelled: boolean) => void }>();

/** Makes a prompt's words into one file on the phone (joinedClip.ts). Null on the web, and in tests unless given. */
type Joiner = typeof import("./joinedClip").joinedClip;
let joiner: Joiner | null | undefined;
function wordJoiner(): Joiner | null {
  if (platformOs === "web") return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    if (joiner === undefined) joiner = (require("./joinedClip") as typeof import("./joinedClip")).joinedClip;
  } catch {
    joiner = null;
  }
  return joiner ?? null;
}

/** For tests: stand-ins for the audio module, the clips' files and the joiner. */
export function setAudioForTests(
  module: AudioModule | null,
  clipSources: Record<RecordedVoice, Record<string, number>> | null,
  join: Joiner | null = null,
) {
  joiner = module ? join : undefined;
  audio = module;
  audioFaked = module != null;
  files = clipSources;
  players.clear();
  playing.clear();
  webClipsBlocked = false;
}

/** How often an Android player reports how far it has got: often enough to end a word on time with the screen locked. */
const STATUS_MS = 50;
function createPlayer(source: number | string): AudioPlayer {
  if (platformOs === "android") return audioModule().createAudioPlayer(source, { updateInterval: STATUS_MS });
  // iPhone: otherwise each word ending switches the phone's sound off 0.1 s
  // later unless another is already heard, which could cut into the next word.
  // Clips mix with other apps' sound, so leaving it on interrupts nothing.
  if (platformOs === "ios") return audioModule().createAudioPlayer(source, { keepAudioSessionActive: true });
  return audioModule().createAudioPlayer(source);
}

function playerFor(key: string, voice: RecordedVoice): AudioPlayer | null {
  try {
    const id = `${voice}/${key}`;
    let p = players.get(id);
    if (!p) {
      const source = clipFiles()[voice]?.[key];
      if (source == null) return null;
      p = createPlayer(source);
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

/** Each player's current use: a fade-out finishing late must not pause the player's next use. */
const uses = new WeakMap<AudioPlayer, number>();
/** Players whose volume a fade-out lowered and hasn't put back yet. */
const lowered = new WeakSet<AudioPlayer>();

/**
 * Stops a player with a short fade (about 5 ms), never a hard cut, which
 * clicks; its volume is put back once it's paused. Only for stopping (mute,
 * hush, a prompt cut off). Timers are coarse on a phone, so the fade is in
 * two steps rather than a smooth ramp. With the screen locked, timers have
 * stopped, so it's paused at once instead of playing on, quieter, under
 * whatever cut it off.
 */
function fadeOutPlayer(p: AudioPlayer) {
  const use = uses.get(p);
  const step = Math.max(1, Math.round((STOP_RAMP_S * 1000) / 2));
  const set = (v: number) => {
    try {
      p.volume = v;
    } catch {
      // No volume control (iPhone browsers): the pause still stops it.
    }
  };
  const pause = () => {
    try {
      p.pause();
    } catch {
      // Already stopped.
    }
  };
  if (timersStopped()) return pause();
  lowered.add(p);
  set(0.4);
  later(() => {
    if (uses.get(p) !== use) return;
    set(0);
    later(() => {
      if (uses.get(p) !== use) return;
      pause();
      set(1);
      lowered.delete(p);
    }, step);
  }, step);
}

interface PlayingClip {
  stop: (cancelled: boolean) => void;
  /** How much of a joined word is still to be heard, in ms. Null if the player doesn't say. */
  leftMs: () => number | null;
}

/** A word with no more than this left when its time is up is ended: its own fade has begun. */
const TAIL_MS = 30;
/** A word with more than this left when the next is due was late being heard: the next waits for it. */
const BEHIND_MS = 150;

/**
 * Plays one clip from its start. `onEnd(true)` once it finishes; `onEnd(false)`
 * if it can't be wound back to its start, can't play, errors, or isn't done
 * within `maxMs` of starting to play. Called at most once. Stopped by
 * stopClips() (with a 5 ms fade): `onCancel` if given, else nothing.
 * `onPlay` is told the moment it's asked to play. Null if it can't start.
 */
function playClip(
  key: string,
  voice: RecordedVoice,
  maxMs: number,
  onEnd: (ok: boolean) => void,
  onCancel?: () => void,
  /** If given: not started within this long counts as failed, and `onNoStart` is told. */
  start?: { ms: number; onNoStart: () => void },
  onPlay?: () => void,
  word?: {
    /** Its own player (a word said twice in one prompt), instead of the shared one for its key. */
    player?: AudioPlayer;
    /** Its exact length in samples at 24 kHz (clipLengths.ts): it ends there, padding never heard. */
    samples?: number;
  },
): PlayingClip | null {
  const p = word?.player ?? playerFor(key, voice);
  if (!p) return null;
  uses.set(p, (uses.get(p) ?? 0) + 1);
  let over = false;
  let sub: { remove: () => void } | undefined;
  let cancelLimit = () => {};
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  let started = false;
  let exactEnd: ReturnType<typeof setTimeout> | undefined;
  let offsetS = 0;
  const entry = {
    leftMs: () => {
      if (!word?.samples) return null;
      try {
        const left = (word.samples / CLIP_SAMPLE_RATE - (p.currentTime - offsetS)) * 1000;
        return Number.isFinite(left) ? left : null;
      } catch {
        return null;
      }
    },
    stop: (cancelled: boolean) => {
      if (over) return;
      over = true;
      cancelLimit();
      clearTimeout(startTimer);
      clearTimeout(exactEnd);
      sub?.remove();
      playing.delete(entry);
      if (cancelled) fadeOutPlayer(p);
      else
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
  cancelLimit = later(() => end(false), maxMs);
  try {
    sub = p.addListener("playbackStatusUpdate", (s: AudioStatus) => {
      if (s.playing || s.didJustFinish) started = true;
      if (s.didJustFinish) end(true);
      else if (s.error) end(false);
      // Screen locked, no timer to end it at its exact length: its player's
      // reports do (STATUS_MS), so the silence after it isn't waited for.
      else if (timersStopped() && s.playing && (entry.leftMs() ?? Infinity) <= TAIL_MS) end(true);
    });
  } catch {
    entry.stop(false);
    return null;
  }
  // Wound back to the start first. A player that didn't drop the AAC
  // encoder's priming (the file's own trim data) starts after it, so the
  // word itself starts on time. A failed seek is a failed start.
  offsetS = startOffsetS(p, word?.samples);
  // Exactly there: an iPhone may otherwise start from anywhere near it.
  p.seekTo(offsetS, 0, 0).then(
    () => {
      if (over) return;
      try {
        // Back to full volume if an earlier stop was still fading it: a clip
        // restarted then stayed at 0.4 or silent (review, 27 Dec 2026).
        // Otherwise untouched: normal playback never changes the gain.
        if (lowered.has(p)) {
          try {
            p.volume = 1;
          } catch {
            // No volume control (iPhone browsers).
          }
          lowered.delete(p);
        }
        p.play();
        onPlay?.();
        // Ends at its exact length: the trailing padding is never heard, and
        // it's paused where its own 5 ms fade has already reached silence.
        // Only if it really started: a stalled player is still caught by maxMs.
        // Not with the screen locked: a timer still goes off now and then, and
        // cut off a word that was slow to load; the clip's own finish ends it.
        // A player can say it's playing well before it's heard, the first time
        // above all: ended by the clock alone, a short word was never heard
        // (Android emulator, 29 Dec 2026). So by how far it has got.
        if (word?.samples) {
          const atEnd = () => {
            if (timersStopped() || !(started || isPlaying(p))) return;
            const left = entry.leftMs();
            if (left != null && left > TAIL_MS) exactEnd = setTimeout(atEnd, left);
            else end(true);
          };
          exactEnd = setTimeout(atEnd, (word.samples / CLIP_SAMPLE_RATE) * 1000);
        }
        // The time limit runs from when it actually starts playing.
        cancelLimit();
        cancelLimit = later(() => end(false), maxMs);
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
  return entry;
}

/** A word this late after the one before finished has lost its timer (the phone has just locked). */
const LATE_WORD_MS = 250;

type JoinResult = "played" | "failed" | "cancelled";

/** Whether a player says it's playing or has moved on from its start. */
function isPlaying(p: AudioPlayer): boolean {
  try {
    return p.playing === true || p.currentTime > 0;
  } catch {
    return false;
  }
}

/**
 * Where to start a clip, in seconds: after the AAC priming (1,024 samples)
 * if the player kept it (its length is the exact one plus at least that),
 * else at 0. Android's and Apple's players normally drop it already.
 */
function startOffsetS(p: AudioPlayer, samples: number | undefined): number {
  if (!samples) return 0;
  let duration = 0;
  try {
    duration = p.duration;
  } catch {
    return 0;
  }
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  return duration * CLIP_SAMPLE_RATE - Math.max(samples, CLIP_MIN_SAMPLES) >= AAC_PRIMING_SAMPLES ? AAC_PRIMING_SAMPLES / CLIP_SAMPLE_RATE : 0;
}

/**
 * Android with the screen locked: the phone's own player goes through the
 * whole list, so the app being busy can't hold up the next word. Started one
 * by one, each word waited while a position was dealt with, and an EMER took
 * 18 s instead of 5 (Android emulator, 30 Dec 2026). Null if it can't start.
 */
function playList(sources: (number | string)[], samples: (number | undefined)[], maxMs: number): Promise<JoinResult> | null {
  let list: AudioPlaylist;
  try {
    const made = audioModule().createAudioPlaylist?.({ sources });
    if (!made) return null;
    list = made;
  } catch {
    return null;
  }
  return new Promise<JoinResult>((resolve) => {
    let over = false;
    let sub: { remove: () => void } | undefined;
    let cancelLimit = () => {};
    const finish = (r: JoinResult) => {
      if (over) return;
      over = true;
      cancelLimit();
      playing.delete(entry);
      try {
        sub?.remove();
        list.pause();
        list.destroy();
        list.release();
      } catch {
        // Already gone.
      }
      resolve(r);
    };
    const entry = { stop: (cancelled: boolean) => finish(cancelled ? "cancelled" : "failed") };
    playing.add(entry);
    // Each word's file, its silence included, and one word's limit for starting.
    const wholeS = samples.reduce<number>((sum, n) => sum + Math.max(n ?? 0, CLIP_MIN_SAMPLES), 0) / CLIP_SAMPLE_RATE;
    cancelLimit = later(() => finish("failed"), wholeS * 1000 + maxMs);
    try {
      // Android reports an error here too, though the types leave it out.
      sub = list.addListener("playlistStatusUpdate", (s: AudioPlaylistStatus & { error?: unknown }) => {
        if (s.error) finish("failed");
        else if (s.didJustFinish) finish("played");
      });
      list.play();
    } catch {
      finish("failed");
    }
  });
}

/** The voice's file is read and the words joined within this, or they're played one by one. */
const JOIN_MAX_MS = 700;

/** The words as one file, or null if that isn't possible in time. "cancelled" if stopped meanwhile. */
function joinInTime(join: Joiner, voice: RecordedVoice, keys: readonly string[]): Promise<JoinedClip | null | "cancelled"> {
  return new Promise((resolve) => {
    let cancelLimit = () => {};
    const finish = (r: JoinedClip | null | "cancelled") => {
      cancelLimit();
      playing.delete(entry);
      resolve(r);
    };
    const entry = { stop: (cancelled: boolean) => finish(cancelled ? "cancelled" : null) };
    playing.add(entry);
    cancelLimit = later(() => finish(null), JOIN_MAX_MS);
    join(voice, keys).then(finish, () => finish(null));
  });
}

/**
 * Plays a prompt joined into one file: nothing starts between its words, so
 * they run on as recorded, locked or not. "failed" if it errors or gets no
 * further for `maxMs`: say it with the voice.
 */
function playFile(clip: JoinedClip, maxMs: number): Promise<JoinResult> {
  return new Promise<JoinResult>((resolve) => {
    let p: AudioPlayer;
    try {
      p = createPlayer(clip.uri);
    } catch {
      return resolve("failed");
    }
    let over = false;
    let sub: { remove: () => void } | undefined;
    let cancelCheck = () => {};
    const finish = (r: JoinResult) => {
      if (over) return;
      over = true;
      cancelCheck();
      playing.delete(entry);
      try {
        sub?.remove();
      } catch {
        // Already gone.
      }
      if (r === "cancelled") fadeOutPlayer(p);
      else if (r === "failed")
        try {
          p.pause();
        } catch {
          // Already stopped.
        }
      // After any 5 ms fade has finished with it.
      later(() => {
        try {
          p.remove();
        } catch {
          // Already gone.
        }
      }, 50);
      resolve(r);
    };
    const entry = { stop: (cancelled: boolean) => finish(cancelled ? "cancelled" : "failed") };
    playing.add(entry);
    const position = () => {
      try {
        return p.currentTime || 0;
      } catch {
        return 0;
      }
    };
    // Given up on when it gets no further, not after its whole length: an
    // EMER that never starts must reach the voice quickly.
    const watch = (from: number) => {
      cancelCheck = later(() => {
        const at = position();
        if (at * 1000 >= clip.ms - 100) finish("played");
        else if (at <= from) finish("failed");
        else watch(at);
      }, maxMs);
    };
    try {
      sub = p.addListener("playbackStatusUpdate", (s: AudioStatus) => {
        if (s.error) finish("failed");
        else if (s.didJustFinish) finish("played");
      });
      p.play();
      watch(0);
    } catch {
      finish("failed");
    }
  });
}

/**
 * An EMER's beeps and words as one list, on Android with the screen locked, so
 * nothing the app does can come between them. Null anywhere else, or if it
 * can't start: the beeps, then playEmerClips.
 */
export function playEmerInOne(beeps: number, keys: readonly string[]): Promise<EmerClipsResult> | null {
  if (platformOs !== "android" || !timersStopped() || !naturalPromptsOn() || !keys.length) return null;
  const voice = recordedVoice();
  const sources = keys.map((k) => clipFiles()[voice]?.[k]);
  if (sources.some((s) => s == null)) return null;
  try {
    void audioModule().setAudioModeAsync(AUDIO_MODE);
  } catch {
    return null;
  }
  const byWord = () =>
    playList([beeps, ...(sources as number[])], [undefined, ...keys.map((k) => CLIP_SAMPLES[voice]?.[k])], EMER_CLIP_MAX_MS);
  const join = wordJoiner();
  if (!join) return byWord();
  return joinInTime(join, voice, keys).then((clip) => {
    if (clip === "cancelled") return clip;
    const run = clip
      ? playList([beeps, clip.uri], [undefined, (clip.ms / 1000) * CLIP_SAMPLE_RATE], EMER_CLIP_MAX_MS)
      : byWord();
    return run ?? "failed";
  });
}

/**
 * Plays clips as one sentence, the words joined with no gap (PM, 5 Dec:
 * crackles and breaks at the joins). Null if they can't start (a clip with
 * no file). Stopped by stopClips(): "cancelled", faded over 5 ms.
 *
 * - Web app: every word scheduled up front, sample-accurate, each cut to its
 *   exact length and overlapping the one before by 5 ms (webClips.ts).
 * - Phone: the words are joined into one file first (joinedClip.ts), exactly
 *   as the web app joins them, and played by one player. Only if that can't
 *   be made: playWords, below.
 */
function playJoined(
  keys: readonly string[],
  voice: RecordedVoice,
  maxMs: number,
  silent: boolean,
): Promise<JoinResult> | null {
  const join = wordJoiner();
  if (!join || !keys.length || keys.some((k) => clipFiles()[voice]?.[k] == null)) return playWords(keys, voice, maxMs, silent);
  try {
    void audioModule().setAudioModeAsync(AUDIO_MODE);
  } catch {
    return null;
  }
  return joinInTime(join, voice, keys).then((clip) => {
    if (clip === "cancelled") return clip;
    return clip ? playFile(clip, maxMs) : (playWords(keys, voice, maxMs, silent) ?? "failed");
  });
}

/**
 * The web app's joined words, and the phone's when they couldn't be made one file.
 *
 * - Phone: each word's player is started on a timer, 5 ms before the one
 *   before ends by its exact length (clipLengths.ts), rather than after it
 *   reports finishing. Close, but not sample-accurate: a phone's timers and
 *   players can be a few milliseconds late (docs/VOICE.md). If a word is late
 *   being heard, the rest each follow the one before finishing.
 * - Android with the screen locked: those timers have stopped, bar the odd
 *   moment when a position arrives (an EMER's callsign lost words to them on
 *   an emulator, 29 Dec 2026), so they're not used: the words go to the phone
 *   as one list (playList). If it locks part-way through, each word left
 *   starts when the one before reports finishing.
 */
function playWords(
  keys: readonly string[],
  voice: RecordedVoice,
  maxMs: number,
  silent: boolean,
): Promise<JoinResult> | null {
  const sources = keys.map((k) => clipFiles()[voice]?.[k]);
  if (!keys.length || sources.some((s) => s == null)) return null;
  const samples = keys.map((k) => CLIP_SAMPLES[voice]?.[k]);
  const web = audioFaked ? null : webClipsModule();
  if (web) {
    void web.webAudio.setAudioModeAsync({ playsInSilentMode: silent });
    const seq = web.playSequence(
      keys.map((k, i) => ({ source: sources[i]!, samples: samples[i] })),
      maxMs,
    );
    const entry = { stop: (cancelled: boolean) => (cancelled ? seq.stop() : undefined) };
    playing.add(entry);
    return seq.done.then((r) => {
      playing.delete(entry);
      return r;
    });
  }
  try {
    void audioModule().setAudioModeAsync(AUDIO_MODE);
  } catch {
    return null;
  }
  if (platformOs === "android" && timersStopped()) {
    const list = playList(sources as number[], samples, maxMs);
    if (list) return list;
  }
  for (const k of keys) playerFor(k, voice);
  // A word said twice in one prompt ("one one" in CN11E, "then" twice) gets
  // its own player for each repeat, made now so it has loaded by its turn:
  // one shared player would be wound back over the first while it's still
  // being said. Released once the prompt is over.
  const extra = new Map<number, AudioPlayer>();
  const seen = new Set<string>();
  keys.forEach((k, i) => {
    if (seen.has(k)) {
      try {
        extra.set(i, createPlayer(sources[i]!));
      } catch {
        // Can't make one: the word plays on the shared player after the first ends.
      }
    }
    seen.add(k);
  });
  const release = () => {
    // After any 5 ms fade has finished with them.
    later(() => {
      for (const p of extra.values())
        try {
          p.remove();
        } catch {
          // Already gone.
        }
    }, 50);
  };
  // Exact lengths for every word: start each on time. Otherwise, one after another.
  const starts = samples.every((n) => n != null) ? joinStartsMs(samples as number[]) : null;
  return new Promise<JoinResult>((resolve) => {
    let over = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const live: PlayingClip[] = [];
    const finish = (r: JoinResult) => {
      if (over) return;
      over = true;
      timers.forEach(clearTimeout);
      if (r === "failed") for (const e of live) e.stop(true);
      release();
      resolve(r);
    };
    let ended = 0;
    let begun = 0;
    /** The timers have been dropped: each word now follows the one before finishing. */
    let following = !starts;
    const startWord = (i: number) => {
      // Once each: by its timer, or by the word before it finishing.
      if (over || i < begun) return;
      begun = i + 1;
      const entry = playClip(
        keys[i]!,
        voice,
        maxMs,
        (ok) => {
          if (!ok) return finish("failed");
          ended++;
          if (ended === keys.length) return finish("played");
          if (i + 1 >= keys.length) return;
          // Not started by its timer: start it now. The other timers are out
          // of step, and would all go off together on unlocking, so they're
          // dropped.
          const follow = () => {
            if (over || begun !== i + 1) return;
            following = true;
            timers.forEach(clearTimeout);
            startWord(i + 1);
          };
          if (following || timersStopped()) follow();
          // Timers running: the next word's own is due about now. If the
          // phone locked in that instant, the next position starts it.
          else later(follow, LATE_WORD_MS);
        },
        () => finish("cancelled"),
        undefined,
        i === 0 && starts
          ? () => {
              // The rest timed from the first word's start.
              if (timersStopped()) return void (following = true);
              for (let j = 1; j < keys.length; j++)
                timers.push(
                  setTimeout(() => {
                    // Locked since: late, and due with others. The word before finishing starts it.
                    if (timersStopped() || begun !== j) return;
                    // Still being said: the rest are all late too, so each now follows the last.
                    if ((live[j - 1]?.leftMs() ?? 0) > BEHIND_MS) {
                      following = true;
                      timers.forEach(clearTimeout);
                    } else startWord(j);
                  }, starts[j]),
                );
            }
          : undefined,
        { player: extra.get(i), samples: samples[i] },
      );
      if (!entry) return finish("failed");
      live.push(entry);
    };
    startWord(0);
  });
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
  if (web && !audioFaked) return runPrompt([key], voice, done, failed);
  try {
    void audioModule().setAudioModeAsync(AUDIO_MODE);
  } catch {
    return false;
  }
  return (
    playClip(
      key,
      voice,
      CLIP_MAX_MS,
      (ok) => (ok ? done() : failed()),
      undefined,
      web ? { ms: WEB_START_MS, onNoStart: () => (webClipsBlocked = true) } : undefined,
    ) != null
  );
}

/** A routine prompt played joined: `done` when it's finished, `failed` if a word wouldn't play. */
function runPrompt(keys: readonly string[], voice: RecordedVoice, done: () => void, failed: () => void): boolean {
  const run = playJoined(keys, voice, CLIP_MAX_MS, false);
  if (!run) return false;
  void run.then((r) => {
    if (r === "played") done();
    else if (r === "failed") failed();
  });
  return true;
}

/**
 * A routine prompt stitched from the recorded voice's phrases ("In 200
 * yards" + "turn right"), when every one is recorded and the clips are on,
 * joined with no gap. True: under way; `done` once it finishes, or `failed`
 * if a word won't play (it stops: say the full prompt with the phone's
 * voice). False: say it with the voice now (or as a single recorded phrase).
 */
export function playPromptClips(keys: readonly string[], done: () => void, failed: () => void): boolean {
  if (!naturalPromptsOn() || !keys.length) return false;
  const web = platformOs === "web";
  if (web && (webClipsBlocked || !webAudioAwake())) return false;
  const voice = recordedVoice();
  if (!keys.every((k) => isRecorded(k, voice))) return false;
  return runPrompt(keys, voice, done, failed);
}

/**
 * Gets clips ready now, so they play without a wait later: an EMER's
 * callsign is joined while its beeps play. With none, only the voice is loaded.
 */
export function prepareClips(keys: readonly string[], voice: RecordedVoice = recordedVoice()) {
  if (!naturalPromptsOn()) return;
  const web = webClipsModule();
  if (web) {
    const sources = keys.map((k) => clipFiles()[voice]?.[k]).filter((s): s is number => s != null);
    web.preloadWeb(sources);
    return;
  }
  const join = wordJoiner();
  if (join) void join(voice, keys);
  else for (const k of keys) playerFor(k, voice);
}

/**
 * Plays an EMER's clips as one sentence (its callsign, then "needs urgent
 * assistance"), joined with no gap, on silent too. "failed" as soon as one
 * fails to start or stalls past EMER_CLIP_MAX_MS (the rest stop): say the
 * EMER with the voice. "cancelled" if stopClips() stops it (mute,
 * navigation ending): say nothing.
 */
export async function playEmerClips(
  keys: readonly string[],
  voice: RecordedVoice = recordedVoice(),
): Promise<EmerClipsResult> {
  if (!naturalPromptsOn() || !keys.length) return "failed";
  // The web app before any tap: no clip can play, so the voice says it at once.
  if (platformOs === "web" && !webAudioAwake()) return "failed";
  const run = playJoined(keys, voice, EMER_CLIP_MAX_MS, true);
  return run ? await run : "failed";
}

/**
 * The sample in Account → Map and voice: the chosen recorded voice saying two
 * routine phrases, joined as the app joins them, so the crew hear the voice
 * the app will use. Played after a tap, so it works on the web app too.
 * False if it couldn't play.
 */
export async function playVoiceSample(keys: readonly string[], voice: RecordedVoice): Promise<boolean> {
  stopClips();
  const run = playJoined(keys, voice, CLIP_MAX_MS, false);
  return run ? (await run) === "played" : false;
}

// The web app: the first tap anywhere wakes Web Audio and loads the chosen voice's clips.
webClipsModule()?.wakeOnTap(() => Object.values(clipFiles()[recordedVoice()] ?? {}));
