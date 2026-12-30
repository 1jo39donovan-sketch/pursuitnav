// Speaking directions: the best British voice the phone has (free, works
// offline), at the crew's chosen speed, one prompt at a time. A new prompt
// no longer cuts off the one being said ("Re-routing. Drive nor… turn
// right." in the 29 Oct trial): routine prompts wait their turn, and only a
// "turn now" or arrival may interrupt.
import * as Speech from "expo-speech";

import { later } from "../location/fixClock";
import { store } from "../storage/store";
import {
  playEmerClips,
  playEmerInOne,
  playPromptClip,
  playPromptClips,
  prepareClips,
  recordedVoice,
  stopClips,
  type EmerClipsResult,
} from "./clipPlayer";
import { pronounced } from "./spokenText";

export interface VoiceOption {
  id: string;
  name: string;
  language: string;
  /** Higher is better: premium and enhanced voices first. */
  score: number;
}

/** How natural a voice is likely to sound, from what the phone says about it. */
function scoreOf(
  v: { identifier: string; name: string; quality?: string; language: string },
  prefer?: VoiceSex,
): number {
  const id = `${v.identifier} ${v.name}`.toLowerCase();
  let s = 0;
  if (/premium/.test(id)) s += 40;
  if (/enhanced/.test(id) || v.quality === "Enhanced") s += 30;
  // Android's Google voices (and Chrome's "Google UK English") sound far better than the old engines.
  if (/google/.test(id)) s += 20;
  // Where the phone has both, the one that matches the recorded voice (5 Dec
  // 2026: Emma is the default, so a prompt with no clip sounds like her, not
  // like a man). Less than a voice being on the phone or sounding natural.
  if (prefer && sexOf(id) === prefer) s += 4;
  // Android (expo-speech gives identifier = name, e.g. "en-gb-x-gbb-local",
  // with quality "Enhanced" or "Default": never "google" or "premium").
  // Voices on the phone first: they work with no signal.
  if (/-local\b/.test(id)) s += 5;
  if (/network/.test(id)) s -= 5; // needs signal
  // Apple's novelty voices aren't for directions.
  if (
    /eloquence|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|grandma|grandpa|rocko|shelley|reed|sandy|flo/.test(
      id,
    )
  )
    s -= 100;
  if (/^en[-_]gb/i.test(v.language)) s += 10;
  return s;
}

/** Which sex a voice sounds, from its name, if known. */
export type VoiceSex = "female" | "male";
const FEMALE =
  /\b(female|serena|kate|stephanie|martha|libby|sonia|maisie|hazel|susan|fiona|moira|tessa|karen)\b|en-gb-x-gb[acg]\b|en-gb-x-gb[acg]-/;
const MALE = /\b(male|daniel|arthur|oliver|malcolm|ryan|thomas|george|rishi)\b|en-gb-x-gb[bd]\b|en-gb-x-gb[bd]-/;
function sexOf(id: string): VoiceSex | null {
  // "female" contains "male": test female first.
  if (FEMALE.test(id)) return "female";
  if (MALE.test(id)) return "male";
  return null;
}
/** The phone voice to prefer when nobody has chosen one: the same sex as the recorded voice. */
export function preferredSex(): VoiceSex {
  return recordedVoice() === "george" ? "male" : "female";
}

/** At or above this, a voice sounds natural (Premium, Enhanced or Google); below, it's the phone's basic one. */
export const NATURAL_SCORE = 20;

/** Whether the best voice the phone has sounds natural, or only its basic, robotic one. */
export function hasNaturalVoice(ranked: readonly VoiceOption[]): boolean {
  return (ranked[0]?.score ?? 0) >= NATURAL_SCORE;
}

/** British English voices on the phone, best first (other English as a fallback when there are none). */
export function rankVoices(
  voices: readonly { identifier: string; name: string; quality?: string; language: string }[],
  /** Without signal, network voices (Android's "-network") can't speak: left out. */
  opts: { online?: boolean; prefer?: VoiceSex } = {},
): VoiceOption[] {
  const usable = opts.online === false ? voices.filter((v) => !isNetworkVoice(v)) : voices;
  const gb = usable.filter((v) => /^en[-_]gb/i.test(v.language));
  const pool = gb.length ? gb : usable.filter((v) => /^en/i.test(v.language));
  const ranked = pool
    .map((v) => ({ id: v.identifier, name: cleanName(v.name), language: v.language, score: scoreOf(v, opts.prefer) }))
    .filter((v) => v.score > -50)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  // Safari lists some voices twice ("Daniel", "Daniel"): keep the better of each name.
  const seen = new Set<string>();
  return ranked.filter((v) => !seen.has(v.name) && seen.add(v.name));
}

/** A voice that needs signal to speak (Android's "en-gb-x-gbd-network"). */
export function isNetworkVoice(v: { identifier: string; name: string }): boolean {
  return /network/i.test(`${v.identifier} ${v.name}`);
}

/** "Serena (Enhanced)" stays; "com.apple.voice.compact.en-GB.Daniel" becomes "Daniel". */
function cleanName(name: string): string {
  const tail = name.split(".").pop() ?? name;
  return /\s/.test(name) || !name.includes(".") ? name : tail;
}

export type VoiceRate = "normal" | "faster";
export const RATES: Record<VoiceRate, number> = { normal: 1, faster: 1.15 };

export function voiceSettings(): { voiceId: string | null; voiceName: string | null; rate: VoiceRate } {
  const voiceId = store.getSetting("voiceId") || null;
  return {
    voiceId,
    voiceName: voiceId ? store.getSetting("voiceName") || null : null,
    rate: store.getSetting("voiceRate") === "faster" ? "faster" : "normal",
  };
}

export function setVoiceSettings(s: { voiceId?: string | null; voiceName?: string | null; rate?: VoiceRate }) {
  if (s.voiceId !== undefined) store.setSetting("voiceId", s.voiceId ?? "");
  if (s.voiceName !== undefined) store.setSetting("voiceName", s.voiceName ?? "");
  if (s.rate) store.setSetting("voiceRate", s.rate);
  best = undefined;
  looked = false;
  lookForVoice();
}

/**
 * The phone's voices, or [] if it doesn't say within a moment. expo-speech's
 * web version waits for Safari's "voices changed" event, which can never come
 * (or go to another caller): waiting on it once left the 30 Oct drives silent.
 */
function voicesSoon(): Promise<Speech.Voice[]> {
  return Promise.race([
    Speech.getAvailableVoicesAsync().catch(() => []),
    new Promise<Speech.Voice[]>((done) => void later(() => done([]), VOICES_WAIT_MS)),
  ]);
}
const VOICES_WAIT_MS = 1500;

// The voice to use, once known: the crew's choice if the phone still has it,
// else the best there is. Speaking never waits for it; until it's known the
// phone's default voice speaks.
let best: string | undefined;
/** Its name, for the field-test recorder. */
let bestName: string | null = null;
let looked = false;
/** The sex `best` was chosen for: Emma or George changed in Account means choosing again. */
let lookedFor: VoiceSex | null = null;
/** Whether the phone has signal (navigation tells us): network voices only then. */
let online = true;

/** Navigation's link state: with no signal, the voice is chosen from those on the phone. */
export function setVoiceOnline(on: boolean) {
  if (on === online) return;
  online = on;
  best = undefined;
  looked = false;
  lookForVoice();
}
function lookForVoice() {
  const prefer = preferredSex();
  if (lookedFor !== prefer) {
    lookedFor = prefer;
    best = undefined;
    looked = false;
  }
  if (looked) return;
  looked = true;
  void voicesSoon().then((voices) => {
    const ranked = rankVoices(voices, { online, prefer });
    const chosen = voiceSettings().voiceId;
    best = ranked.find((v) => v.id === chosen)?.id ?? ranked[0]?.id;
    bestName = ranked.find((v) => v.id === best)?.name ?? null;
    // Nothing listed yet (Safari fills the list late): look again next time.
    if (!voices.length) looked = false;
  });
}

export function availableVoices(): Promise<VoiceOption[]> {
  return voicesSoon().then((voices) => rankVoices(voices, { prefer: preferredSex() }));
}

/** A queued prompt older than this is dropped: it's about a place already passed. */
const STALE_MS = 6000;

interface Queued {
  text: string;
  at: number;
  clips?: readonly string[] | null;
}

let speaking = false;
let queue: Queued[] = [];

export type SpeechState = "start" | "done" | "stopped";
/** Which way a prompt was spoken, for the field-test recorder: a recorded clip or the phone's voice (and which). */
export interface SpokenBy {
  path: "clip" | "phone voice";
  voice: string | null;
}
type Heard = (state: SpeechState, text: string, by: SpokenBy) => void;
let heard: Heard | null = null;
/** Tells the field-test recorder when each prompt starts, finishes or is cut off, and how it was spoken. */
export function onSpeech(listener: Heard | null) {
  heard = listener;
}
/** If the phone never says a prompt finished, carry on after this. */
const STUCK_MS = 12_000;
let cancelStuck = () => {};

/**
 * Which prompt is current. Each prompt's callbacks (done, stopped, a clip
 * ending or failing) act only while it's still the current one, so a late
 * callback from a prompt that was cut off can't end or skip the next (PM's
 * review of #174, 4 Dec).
 */
let current = 0;
/** An EMER is sounding (its beeps, then its callsign): other prompts wait. */
let emerPlaying = false;
/** Which EMER is current: mute ends it, and a late finish of an ended one does nothing. */
let emerRun = 0;

function sayNow(text: string, voice?: string, voiceName?: string | null, clips?: readonly string[] | null) {
  lookForVoice();
  const me = ++current;
  speaking = true;
  cancelStuck();
  const done = () => {
    if (me !== current) return;
    cancelStuck();
    if (!speaking) return;
    speaking = false;
    next();
  };
  cancelStuck = later(done, STUCK_MS);
  // A recorded clip for exactly this prompt, if there is one, started at
  // once. If it fails or runs too long, it's stopped and the voice says it.
  const clip: SpokenBy = { path: "clip", voice: null };
  // Stitched from the recorded voice's phrases when it has them all (no road
  // names), else a single recorded phrase for exactly this text.
  const play = clips?.length
    ? (ok: () => void, failed: () => void) => playPromptClips(clips, ok, failed) || playPromptClip(text, ok, failed)
    : (ok: () => void, failed: () => void) => playPromptClip(text, ok, failed);
  if (
    play(
      () => {
        if (me !== current) return;
        heard?.("done", text, clip);
        done();
      },
      () => {
        if (me !== current) return;
        heard?.("stopped", text, clip);
        speakWithVoice(text, me, done, voice, voiceName);
      },
    )
  ) {
    heard?.("start", text, clip);
    return;
  }
  // Next (docs/VOICE.md): a server-cached recording of this exact line in the
  // chosen voice, if one is already on the phone (promptAudio.cachedAudio).
  // Nothing is cached yet, so the phone's voice says it, without waiting.
  speakWithVoice(text, me, done, voice, voiceName);
}

/** The phone's voice says a prompt; its callbacks count only while it's still prompt `me`. */
function speakWithVoice(text: string, me: number, done: () => void, voice?: string, voiceName?: string | null) {
  const by: SpokenBy = { path: "phone voice", voice: (voice ? voiceName : bestName) ?? "phone default" };
  // Called straight away, not after waiting for anything: Safari only lets a
  // page speak promptly, and a prompt said late is about a junction passed.
  Speech.speak(pronounced(text), {
    language: "en-GB",
    voice: voice ?? best,
    rate: RATES[voiceSettings().rate],
    // iOS: its own audio session, so music or a radio app is lowered, not stopped.
    useApplicationAudioSession: false,
    onStart: () => heard?.("start", text, by),
    onDone: () => {
      heard?.("done", text, by);
      done();
    },
    onStopped: () => {
      heard?.("stopped", text, by);
      if (me !== current) return;
      cancelStuck();
      speaking = false;
    },
    onError: () => {
      heard?.("stopped", text, by);
      done();
    },
  });
}

function next() {
  if (emerPlaying) return;
  const now = Date.now();
  queue = queue.filter((q) => now - q.at <= STALE_MS);
  const item = queue.shift();
  if (item) sayNow(item.text, undefined, undefined, item.clips);
}

/** Other sounds that stop with the voice (the EMER beeps, registered by alertSound.ts). */
const stopHooks = new Set<() => void>();
export function addStopHook(stop: () => void) {
  stopHooks.add(stop);
}

/** Stops whatever is being said, by the voice or a clip, and the EMER beeps; the current prompt's callbacks no longer count. */
function stopAll() {
  current++;
  cancelStuck();
  speaking = false;
  stopClips();
  for (const stop of stopHooks) stop();
  void Speech.stop();
}

/**
 * Says a prompt. "urgent" (turn now, arrived) stops what's being said (voice
 * or clip) and anything waiting; "normal" waits for the current prompt to
 * finish. While an EMER plays from clips, both wait for it.
 */
export function say(
  text: string,
  priority: "urgent" | "normal" = "normal",
  /** The same prompt from the recorded voice's phrases (voice.ts Callout.clips). */
  clips?: readonly string[] | null,
) {
  if (emerPlaying) {
    queue = [{ text, at: Date.now(), clips }];
    return;
  }
  if (priority === "urgent") {
    queue = [];
    stopAll();
    sayNow(text, undefined, undefined, clips);
    return;
  }
  if (!speaking) {
    sayNow(text, undefined, undefined, clips);
    return;
  }
  // At most one waiting: a newer routine prompt replaces an older one.
  queue = [{ text, at: Date.now(), clips }];
}

/**
 * Drops routine prompts (queued or being said) but leaves an EMER that's
 * sounding: for navigation opening or closing, which mustn't cut off an alert
 * (review, 27 Dec 2026).
 */
export function clearRoutine() {
  queue = [];
  if (!emerPlaying) stopAll();
}

/** Silence now (muted, or navigation ended): the voice, any clip, and an EMER sounding (it ends quietly). */
export function hush() {
  queue = [];
  emerRun++;
  emerPlaying = false;
  stopAll();
}

/**
 * An EMER, in this order and nothing else in between: anything being said
 * (voice or clip) stops, the three beeps play in full, then the callsign and
 * "needs urgent assistance" from recorded clips (on silent) when every one is
 * recorded. If there are no clips, or one fails to start or stalls, the
 * phone's voice says the sentence at once (sayEmer), once. Prompts that come
 * in meanwhile wait. Mute (hush) ends it quietly.
 */
export async function announceEmer(
  clips: readonly string[] | null,
  spoken: string,
  beeps: () => Promise<void> = async () => {},
  /** The beeps' file, to play in one go with the words on a locked Android phone. */
  beepsFile?: number,
) {
  stopAll();
  // From here on, only hush() stops the beeps.
  const run = ++emerRun;
  emerPlaying = true;
  let result: EmerClipsResult | "voice" = "voice";
  // Loaded while the beeps play, so the callsign follows them without a wait.
  if (clips) prepareClips(clips);
  try {
    const whole = clips && beepsFile != null ? playEmerInOne(beepsFile, clips) : null;
    if (whole) result = await whole;
    if (run !== emerRun) return;
    // The usual way, also if that failed part-way: better twice than not at all.
    if (!whole || result === "failed") {
      await beeps();
      if (run !== emerRun) return;
      if (clips) result = await playEmerClips(clips);
    }
  } finally {
    if (run === emerRun) emerPlaying = false;
  }
  if (run !== emerRun || result === "cancelled") return;
  if (result === "played") {
    next();
    return;
  }
  await sayEmer(spoken);
}

export type TestState = "speaking" | "done" | "silent";
/** No start from the phone within this: speech is blocked or muted. */
const SILENT_AFTER_MS = 3000;

/**
 * Says a sample with the chosen voice and speed, for the Session picker, and
 * tells the picker how it went: speaking, done, or silent (it never started,
 * so the browser blocked it or the phone has no voice).
 */
export function testVoice(onState: (s: TestState) => void = () => {}) {
  hush();
  lookForVoice();
  let started = false;
  const silent = setTimeout(() => {
    if (!started) onState("silent");
  }, SILENT_AFTER_MS);
  onState("speaking");
  Speech.speak(pronounced("In 200 yards, turn left onto Clapham Road. Then the second right, towards Southwark."), {
    language: "en-GB",
    voice: best,
    rate: RATES[voiceSettings().rate],
    useApplicationAudioSession: false,
    onStart: () => {
      started = true;
    },
    onDone: () => {
      clearTimeout(silent);
      onState("done");
    },
    onStopped: () => {
      clearTimeout(silent);
      onState("done");
    },
    onError: () => {
      clearTimeout(silent);
      onState("silent");
    },
  });
}

/**
 * An EMER, said in the good voice: the crew's choice, else Martha (a natural
 * British voice on iPhones and Macs), else the best the phone has. Waits for
 * the phone's voice list first: the first prompt of a session otherwise came
 * out in the phone's basic voice (4 Dec). Cuts off anything being said.
 */
export async function sayEmer(text: string) {
  const ranked = rankVoices(await voicesSoon(), { online });
  const chosen = voiceSettings().voiceId;
  const voice =
    ranked.find((v) => v.id === chosen) ??
    ranked.find((v) => /martha/i.test(v.name) && v.score >= NATURAL_SCORE) ??
    ranked.find((v) => /martha/i.test(v.name)) ??
    ranked[0];
  queue = [];
  stopAll();
  sayNow(text, voice?.id, voice?.name ?? null);
}
