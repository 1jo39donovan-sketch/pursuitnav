import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AAC_PRIMING_SAMPLES, STOP_RAMP_S } from "../clipJoin";
import { playSequence, resetWebAudioForTests, wakeOnTap, webAudio, webAudioRunning } from "../webClips";

vi.mock("expo-asset", () => ({ Asset: { fromModule: (n: number) => ({ uri: `/clips/${n}.m4a` }) } }));

/** Decoded lengths by file, in samples at the buffer's rate (as a browser that keeps the AAC padding returns them). */
const decoded = new Map<number, number>();
let decodeRate = 24000;

/** A stand-in for the browser's Web Audio: starts "suspended", like iPhone Safari before a tap. */
class FakeContext {
  static last: FakeContext | null = null;
  state: "suspended" | "running" = "suspended";
  currentTime = 10;
  sampleRate = 24000;
  started: FakeNode[] = [];
  gains: FakeGain[] = [];
  constructor() {
    FakeContext.last = this;
  }
  resume() {
    this.state = "running";
    return Promise.resolve();
  }
  decodeAudioData(data: ArrayBuffer, ok: (b: unknown) => void) {
    const id = new Uint8Array(data)[0]!;
    ok({ length: decoded.get(id) ?? 2400, sampleRate: decodeRate });
  }
  createBuffer() {
    return { length: 1, sampleRate: 22050 };
  }
  createBufferSource() {
    return new FakeNode(this);
  }
  createGain() {
    const g = new FakeGain();
    this.gains.push(g);
    return g;
  }
  get destination() {
    return {};
  }
}
class FakeParam {
  value = 1;
  calls: string[] = [];
  cancelScheduledValues() {
    this.calls.push("cancel");
  }
  setValueAtTime(v: number, t: number) {
    this.calls.push(`set ${v} @${t}`);
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.calls.push(`ramp ${v} @${t.toFixed(3)}`);
  }
}
class FakeGain {
  gain = new FakeParam();
  connect() {}
}
class FakeNode {
  buffer: { length: number; sampleRate: number } | null = null;
  onended: (() => void) | null = null;
  stoppedAt: number | undefined;
  at: number | undefined;
  offset: number | undefined;
  duration: number | undefined;
  constructor(private readonly c: FakeContext) {}
  connect() {}
  start(at?: number, offset?: number, duration?: number) {
    this.at = at;
    this.offset = offset;
    this.duration = duration;
    this.c.started.push(this);
  }
  stop(at?: number) {
    this.stoppedAt = at ?? -1;
  }
}

const listeners = new Map<string, () => void>();

beforeEach(() => {
  resetWebAudioForTests();
  FakeContext.last = null;
  listeners.clear();
  decoded.clear();
  decodeRate = 24000;
  vi.stubGlobal("AudioContext", FakeContext);
  // Each fake file's first byte says which it is, so decoding knows its length.
  vi.stubGlobal(
    "fetch",
    vi.fn((uri: string) => {
      const id = Number(/\/clips\/(\d+)\.m4a/.exec(uri)?.[1] ?? 0);
      return Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new Uint8Array([id]).buffer) });
    }),
  );
  vi.stubGlobal("document", { addEventListener: (type: string, fn: () => void) => listeners.set(type, fn) });
});
afterEach(() => vi.unstubAllGlobals());

const flush = () => new Promise((r) => setTimeout(r, 0));
async function awake() {
  wakeOnTap(() => []);
  listeners.get("click")!();
  await flush();
}

describe("Emma's clips on the web app through Web Audio (iPhone Safari, 5 Dec 2026)", () => {
  it("can't play before a tap, and can after one", async () => {
    wakeOnTap(() => [1, 2]);
    const clip = webAudio.createAudioPlayer(1);
    expect(webAudioRunning()).toBe(false);
    listeners.get("touchend")!();
    await flush();
    expect(webAudioRunning()).toBe(true);
    const seen: { playing: boolean; didJustFinish: boolean }[] = [];
    clip.addListener("playbackStatusUpdate", (s) => seen.push(s));
    clip.play();
    await flush();
    const node = FakeContext.last!.started.at(-1)!;
    expect(seen).toEqual([{ playing: true, didJustFinish: false }]);
    node.onended!();
    expect(seen.at(-1)).toEqual({ playing: false, didJustFinish: true });
  });

  it("a stopped clip fades out over 5 ms (never a hard cut) and never reports finishing", async () => {
    await awake();
    const clip = webAudio.createAudioPlayer(3);
    const seen: unknown[] = [];
    clip.addListener("playbackStatusUpdate", (s) => seen.push(s));
    clip.play();
    await flush();
    const ctx = FakeContext.last!;
    const node = ctx.started.at(-1)!;
    clip.pause();
    expect(ctx.gains.at(-1)!.gain.calls).toEqual(["cancel", "set 1 @10", `ramp 0 @${(10 + STOP_RAMP_S).toFixed(3)}`]);
    expect(node.stoppedAt).toBeCloseTo(10 + STOP_RAMP_S, 9);
    expect(node.onended).toBeNull();
    expect(seen).toHaveLength(1);
  });

  it("a pause before the clip has loaded means it never starts", async () => {
    await awake();
    const clip = webAudio.createAudioPlayer(4);
    const before = FakeContext.last!.started.length;
    clip.play();
    clip.pause();
    await flush();
    expect(FakeContext.last!.started.length).toBe(before);
  });
});

describe("seamless joins (PM, 5 Dec: crackles and breaks between words)", () => {
  it("cuts each clip to its exact length, dropping the AAC padding a browser keeps", async () => {
    // Decoded with the encoder's priming (1,024) and remainder (472) still on.
    decoded.set(1, 28200 + AAC_PRIMING_SAMPLES + 472);
    await awake();
    void playSequence([{ source: 1, samples: 28200 }], 2500);
    await flush();
    const n = FakeContext.last!.started.at(-1)!;
    expect(n.offset! * 24000).toBeCloseTo(AAC_PRIMING_SAMPLES, 6);
    expect(n.duration! * 24000).toBeCloseTo(28200, 6);
  });

  it("starts each word exactly 120 samples (5 ms) before the one before ends: no gap anywhere", async () => {
    // Short ones have silence after them, to 0.8 s (scripts/pad-clips.mjs).
    decoded.set(1, 19200 + 1280);
    decoded.set(2, 19200 + 1280);
    decoded.set(3, 28200 + 1496);
    await awake();
    const seq = playSequence(
      [
        { source: 1, samples: 9288 },
        { source: 2, samples: 11000 },
        { source: 3, samples: 28200 },
      ],
      2500,
    );
    await flush();
    const words = FakeContext.last!.started.slice(-3);
    const t0 = words[0]!.at!;
    const startSamples = words.map((w) => Math.round((w.at! - t0) * 24000));
    expect(startSamples).toEqual([0, 9288 - 120, 9288 - 120 + 11000 - 120]);
    // Each word ends 120 samples after the next begins.
    for (let i = 1; i < words.length; i++) {
      const prevEnd = (words[i - 1]!.at! - t0) * 24000 + words[i - 1]!.duration! * 24000;
      expect(prevEnd - (words[i]!.at! - t0) * 24000).toBeCloseTo(120, 6);
    }
    words[2]!.onended!();
    expect(await seq.done).toBe("played");
  });

  it("scales the counts when the browser decodes at 48 kHz", async () => {
    decodeRate = 48000;
    decoded.set(1, (19200 + 1280) * 2);
    decoded.set(2, (19200 + 1280) * 2);
    await awake();
    FakeContext.last!.sampleRate = 48000;
    void playSequence(
      [
        { source: 1, samples: 9288 },
        { source: 2, samples: 11000 },
      ],
      2500,
    );
    await flush();
    const [a, b] = FakeContext.last!.started.slice(-2);
    expect(a!.offset! * 48000).toBeCloseTo(2048, 6);
    expect(a!.duration! * 48000).toBeCloseTo(9288 * 2, 6);
    expect(Math.round((b!.at! - a!.at!) * 48000)).toBe(9288 * 2 - 240);
  });

  it("never changes a clip's gain while it plays: the gain is only touched to fade a stop", async () => {
    decoded.set(1, 9288);
    decoded.set(2, 9288);
    await awake();
    const seq = playSequence(
      [
        { source: 1, samples: 9288 },
        { source: 2, samples: 9288 },
      ],
      2500,
    );
    await flush();
    const g = FakeContext.last!.gains.at(-1)!;
    expect(g.gain.value).toBe(1);
    expect(g.gain.calls).toEqual([]);
    FakeContext.last!.started.at(-1)!.onended!();
    expect(await seq.done).toBe("played");
    expect(g.gain.calls).toEqual([]);
  });

  it("mute fades every word out over 5 ms and stops them", async () => {
    await awake();
    const seq = playSequence([{ source: 1 }, { source: 2 }], 2500);
    await flush();
    const ctx = FakeContext.last!;
    const words = ctx.started.slice(-2);
    seq.stop();
    expect(ctx.gains.at(-1)!.gain.calls.at(-1)).toBe(`ramp 0 @${(10 + STOP_RAMP_S).toFixed(3)}`);
    expect(words.every((n) => n.stoppedAt != null)).toBe(true);
    expect(await seq.done).toBe("cancelled");
  });

  it("before any tap: fails at once, so the phone's voice says it", async () => {
    expect(await playSequence([{ source: 1 }], 2500).done).toBe("failed");
  });
});
