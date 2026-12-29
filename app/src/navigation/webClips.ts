// Recorded clips (and the EMER beeps) in the web app, through Web Audio.
// iPhone Safari won't let an <audio> element start without a tap of its own,
// so Emma's clips never played there and the phone's voice said everything
// (5 Dec 2026). A Web Audio context woken by any tap keeps playing from then
// on, so the first tap anywhere in the web app wakes it, loads the chosen
// voice's clips, and readies Safari's speech too. Same shape as the bits of
// expo-audio that clipPlayer.ts and alertSound.ts use.
import { Asset } from "expo-asset";

import { joinStarts, overlapAt, STOP_RAMP_S, trimRange } from "./clipJoin";

type Status = { playing: boolean; didJustFinish: boolean };
type Listener = (s: Status) => void;
type Source = number | string;

interface WebAudioWindow {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

let ctx: AudioContext | null = null;
function context(): AudioContext | null {
  if (ctx) return ctx;
  const w = globalThis as unknown as WebAudioWindow;
  const AC = w.AudioContext ?? w.webkitAudioContext;
  if (!AC) return null;
  try {
    ctx = new AC();
  } catch {
    return null;
  }
  return ctx;
}

/** Whether a tap has woken Web Audio: only then can a clip play without one. */
export function webAudioRunning(): boolean {
  return ctx?.state === "running";
}

function uriOf(source: Source): string | null {
  if (typeof source === "string") return source;
  try {
    return Asset.fromModule(source).uri || null;
  } catch {
    return null;
  }
}

const buffers = new Map<Source, Promise<AudioBuffer | null>>();
/** A clip's sound, fetched and decoded once. A failed load is tried again next time. */
function load(source: Source): Promise<AudioBuffer | null> {
  const known = buffers.get(source);
  if (known) return known;
  const c = context();
  const uri = uriOf(source);
  const p: Promise<AudioBuffer | null> =
    !c || !uri
      ? Promise.resolve(null)
      : fetch(uri)
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
          // The callback form: older Safari has no promise form.
          .then((data) => new Promise<AudioBuffer>((ok, fail) => c.decodeAudioData(data, ok, fail)))
          .catch(() => null);
  buffers.set(source, p);
  void p.then((b) => {
    if (!b) buffers.delete(source);
  });
  return p;
}

/** One clip, played from its start each time. */
class WebClip {
  private listeners = new Set<Listener>();
  private node: { node: AudioBufferSourceNode; gain: GainNode } | null = null;
  /** Which play is current: pause() makes a pending one do nothing. */
  private run = 0;

  constructor(private readonly source: Source) {
    void load(source);
  }

  addListener(_event: string, listener: Listener) {
    this.listeners.add(listener);
    return { remove: () => void this.listeners.delete(listener) };
  }

  /** Each play starts from the beginning already. */
  seekTo(_seconds: number): Promise<void> {
    return Promise.resolve();
  }

  play() {
    const me = ++this.run;
    const c = context();
    if (!c) return;
    const waking = c.state === "running" ? Promise.resolve() : c.resume().catch(() => {});
    void Promise.all([load(this.source), waking]).then(([buffer]) => {
      if (me !== this.run || !buffer || c.state !== "running") return;
      const node = c.createBufferSource();
      node.buffer = buffer;
      // Through a gain of 1, used only to fade a stop (never a hard cut).
      const gain = c.createGain();
      node.connect(gain);
      gain.connect(c.destination);
      node.onended = () => {
        if (me !== this.run) return;
        this.node = null;
        this.emit({ playing: false, didJustFinish: true });
      };
      this.node = { node, gain };
      node.start();
      this.emit({ playing: true, didJustFinish: false });
    });
  }

  pause() {
    this.run++;
    const playing = this.node;
    this.node = null;
    const c = ctx;
    if (!playing || !c) return;
    playing.node.onended = null;
    fadeOut(c, playing.gain, [playing.node]);
  }

  private emit(s: Status) {
    for (const l of [...this.listeners]) l(s);
  }
}

interface AudioSessionNavigator {
  audioSession?: { type: string };
}

/** The parts of expo-audio the clips and beeps use, on Web Audio. */
export const webAudio = {
  createAudioPlayer: (source: Source) => new WebClip(source),
  /**
   * Safari 16.4+: an EMER ("playback") is heard on silent; routine clips
   * ("transient") lower other sound briefly, as the phone app does.
   */
  setAudioModeAsync: async (mode: { playsInSilentMode?: boolean }) => {
    const session = (globalThis.navigator as unknown as AudioSessionNavigator | undefined)?.audioSession;
    if (!session) return;
    try {
      session.type = mode.playsInSilentMode ? "playback" : "transient";
    } catch {
      // Not supported: the browser's default.
    }
  },
};

let installed = false;
let speechReady = false;
/** What to load once a tap has woken Web Audio: the chosen voice's clips, the EMER beeps. */
const preloads: (() => readonly Source[])[] = [];
let loadedOnce = false;
/**
 * Wakes Web Audio (and Safari's speech) on every tap until it's running: a
 * phone call or the screen locking can put it back to sleep. `preload` gives
 * the clips to load once it's awake, so the first one plays without a wait.
 */
export function wakeOnTap(preload: () => readonly Source[]) {
  preloads.push(preload);
  if (loadedOnce) for (const s of preload()) void load(s);
  if (installed || typeof document === "undefined") return;
  installed = true;
  const wake = () => {
    const c = context();
    if (c && c.state !== "running") {
      void c.resume().catch(() => {});
      // Old iPhone Safari also wants a sound started inside the tap.
      try {
        const node = c.createBufferSource();
        node.buffer = c.createBuffer(1, 1, 22050);
        node.connect(c.destination);
        node.start(0);
      } catch {
        // Fine: resume() is enough on current browsers.
      }
    }
    if (!speechReady && typeof speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined") {
      // Safari only speaks after it has once spoken inside a tap; a silent
      // word now lets a later prompt (a road name) be said by the voice.
      speechReady = true;
      try {
        const u = new SpeechSynthesisUtterance(" ");
        u.volume = 0;
        speechSynthesis.speak(u);
      } catch {
        // The first prompt said after a tap does the same.
      }
    }
    if (!loadedOnce) {
      loadedOnce = true;
      for (const p of preloads) for (const s of p()) void load(s);
    }
  };
  document.addEventListener("touchend", wake, true);
  document.addEventListener("click", wake, true);
}

/** Starts loading clips now (an EMER's callsign while its beeps play). */
export function preloadWeb(sources: readonly Source[]) {
  for (const s of sources) void load(s);
}

/**
 * Stops with a fade to silence over STOP_RAMP_S (5 ms), never a hard cut,
 * which clicks. Only for stopping (mute, hush, a prompt cut off): normal
 * starts and ends play the files as they are.
 */
function fadeOut(c: AudioContext, gain: GainNode, nodes: readonly AudioBufferSourceNode[]) {
  const now = c.currentTime;
  try {
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0, now + STOP_RAMP_S);
  } catch {
    // An old browser without ramps: the stop below still ends it.
  }
  for (const n of nodes) {
    try {
      n.stop(now + STOP_RAMP_S);
    } catch {
      // Not started, or already ended.
    }
  }
}

/** A clip to join: its file, and its exact length in samples at 24 kHz (clipLengths.ts), if known. */
export interface JoinItem {
  source: Source;
  samples?: number;
}

/**
 * Plays clips as one sentence (an EMER's callsign and "needs urgent
 * assistance", or "In 200 yards" + "turn right"), all scheduled up front,
 * sample-accurate: each is cut to its exact length (the AAC padding
 * dropped) and starts 5 ms before the one before ends, overlapping as a
 * plain sum. No gaps, and no fades added: the files have their own.
 * "failed" if Web Audio isn't awake or a clip can't load within `loadMs`;
 * "cancelled" if stopped. `stop` fades out over 5 ms.
 */
export function playSequence(
  items: readonly JoinItem[],
  loadMs: number,
): { done: Promise<"played" | "failed" | "cancelled">; stop: () => void } {
  let finish: (r: "played" | "failed" | "cancelled") => void = () => {};
  const done = new Promise<"played" | "failed" | "cancelled">((r) => (finish = r));
  let over = false;
  let nodes: AudioBufferSourceNode[] = [];
  let gain: GainNode | null = null;
  const c = context();
  const end = (r: "played" | "failed" | "cancelled") => {
    if (over) return;
    over = true;
    for (const n of nodes) n.onended = null;
    if (c && gain && nodes.length) fadeOut(c, gain, nodes);
    nodes = [];
    finish(r);
  };
  if (!c || c.state !== "running" || !items.length) {
    end("failed");
    return { done, stop: () => {} };
  }
  const timer = setTimeout(() => end("failed"), loadMs);
  void Promise.all(items.map((i) => load(i.source))).then((buffers) => {
    clearTimeout(timer);
    if (over) return;
    if (buffers.some((b) => !b) || c.state !== "running") return end("failed");
    const rate = c.sampleRate;
    const parts = buffers.map((b, i) => {
      const samples = items[i]!.samples;
      // Each buffer's samples at its own rate (the context's, after decoding).
      const range = samples ? trimRange(b!.length, samples, b!.sampleRate) : { start: 0, length: b!.length };
      return { buffer: b!, ...range, rateRatio: rate / b!.sampleRate };
    });
    const lengths = parts.map((p) => Math.round(p.length * p.rateRatio));
    const starts = joinStarts(lengths, overlapAt(rate));
    const t0 = c.currentTime + 0.02;
    gain = c.createGain();
    gain.connect(c.destination);
    nodes = parts.map((p, i) => {
      const node = c.createBufferSource();
      node.buffer = p.buffer;
      node.connect(gain!);
      const sr = p.buffer.sampleRate;
      node.start(t0 + starts[i]! / rate, p.start / sr, p.length / sr);
      return node;
    });
    nodes[nodes.length - 1]!.onended = () => {
      if (over) return;
      over = true;
      nodes = [];
      finish("played");
    };
  });
  return { done, stop: () => end("cancelled") };
}

/** For tests: forget the context, loaded clips and the tap listener. */
export function resetWebAudioForTests() {
  ctx = null;
  buffers.clear();
  installed = false;
  speechReady = false;
  preloads.length = 0;
  loadedOnce = false;
}
