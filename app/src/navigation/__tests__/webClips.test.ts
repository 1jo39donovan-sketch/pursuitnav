import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { playSequence, resetWebAudioForTests, SEQUENCE_GAP_S, wakeOnTap, webAudio, webAudioRunning } from "../webClips";

vi.mock("expo-asset", () => ({ Asset: { fromModule: (n: number) => ({ uri: `/clips/${n}.m4a` }) } }));

/** A stand-in for the browser's Web Audio: starts "suspended", like iPhone Safari before a tap. */
class FakeContext {
  static last: FakeContext | null = null;
  state: "suspended" | "running" = "suspended";
  currentTime = 10;
  started: FakeNode[] = [];
  constructor() {
    FakeContext.last = this;
  }
  resume() {
    this.state = "running";
    return Promise.resolve();
  }
  decodeAudioData(_d: ArrayBuffer, ok: (b: unknown) => void) {
    ok({ duration: 0.5 });
  }
  createBuffer() {
    return {};
  }
  createBufferSource() {
    return new FakeNode(this);
  }
  get destination() {
    return {};
  }
}
class FakeNode {
  buffer: unknown = null;
  onended: (() => void) | null = null;
  stopped = false;
  at: number | undefined;
  constructor(private readonly c: FakeContext) {}
  connect() {}
  start(at?: number) {
    this.at = at;
    this.c.started.push(this);
  }
  stop() {
    this.stopped = true;
  }
}

const listeners = new Map<string, () => void>();

beforeEach(() => {
  resetWebAudioForTests();
  FakeContext.last = null;
  listeners.clear();
  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)) })));
  vi.stubGlobal("document", { addEventListener: (type: string, fn: () => void) => listeners.set(type, fn) });
});
afterEach(() => vi.unstubAllGlobals());

const flush = () => new Promise((r) => setTimeout(r, 0));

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
    const ctx = FakeContext.last!;
    // The tap's silent unlock sound, then the clip.
    const node = ctx.started.at(-1)!;
    expect(seen).toEqual([{ playing: true, didJustFinish: false }]);
    node.onended!();
    expect(seen.at(-1)).toEqual({ playing: false, didJustFinish: true });
  });

  it("stops a clip that's playing, and it never reports finishing", async () => {
    wakeOnTap(() => []);
    listeners.get("click")!();
    const clip = webAudio.createAudioPlayer(3);
    const seen: unknown[] = [];
    clip.addListener("playbackStatusUpdate", (s) => seen.push(s));
    clip.play();
    await flush();
    const node = FakeContext.last!.started.at(-1)!;
    clip.pause();
    expect(node.stopped).toBe(true);
    expect(node.onended).toBeNull();
    expect(seen).toHaveLength(1);
  });

  it("a pause before the clip has loaded means it never starts", async () => {
    wakeOnTap(() => []);
    listeners.get("click")!();
    await flush();
    const clip = webAudio.createAudioPlayer(4);
    const before = FakeContext.last!.started.length;
    clip.play();
    clip.pause();
    await flush();
    expect(FakeContext.last!.started.length).toBe(before);
  });
});

describe("an EMER's words back to back (5 Dec: too slow)", () => {
  it("schedules each word to start as the one before ends, as one sentence", async () => {
    wakeOnTap(() => []);
    listeners.get("click")!();
    await flush();
    const seq = playSequence([1, 2, 3], 2500);
    await flush();
    const ctx = FakeContext.last!;
    const words = ctx.started.slice(-3);
    const expected = [10.02, 10.02 + 0.5 + SEQUENCE_GAP_S, 10.02 + 2 * (0.5 + SEQUENCE_GAP_S)];
    words.forEach((n, i) => expect(n.at).toBeCloseTo(expected[i]!, 6));
    words[2]!.onended!();
    expect(await seq.done).toBe("played");
  });

  it("mute stops every word at once", async () => {
    wakeOnTap(() => []);
    listeners.get("click")!();
    await flush();
    const seq = playSequence([1, 2], 2500);
    await flush();
    const words = FakeContext.last!.started.slice(-2);
    seq.stop();
    expect(words.every((n) => n.stopped)).toBe(true);
    expect(await seq.done).toBe("cancelled");
  });

  it("before any tap: fails at once, so the phone's voice says it", async () => {
    expect(await playSequence([1], 2500).done).toBe("failed");
  });
});
