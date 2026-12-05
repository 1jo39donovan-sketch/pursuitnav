import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetWebAudioForTests, wakeOnTap, webAudio, webAudioRunning } from "../webClips";

vi.mock("expo-asset", () => ({ Asset: { fromModule: (n: number) => ({ uri: `/clips/${n}.m4a` }) } }));

/** A stand-in for the browser's Web Audio: starts "suspended", like iPhone Safari before a tap. */
class FakeContext {
  static last: FakeContext | null = null;
  state: "suspended" | "running" = "suspended";
  started: FakeNode[] = [];
  constructor() {
    FakeContext.last = this;
  }
  resume() {
    this.state = "running";
    return Promise.resolve();
  }
  decodeAudioData(_d: ArrayBuffer, ok: (b: unknown) => void) {
    ok({ duration: 1 });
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
  constructor(private readonly c: FakeContext) {}
  connect() {}
  start() {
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
