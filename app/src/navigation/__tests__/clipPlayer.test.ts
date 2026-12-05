import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  EMER_CLIP_MAX_MS,
  WEB_START_MS,
  playEmerClips,
  playPromptClip,
  playPromptClips,
  recordedVoice,
  setAudioForTests,
  setPlatformForTests,
  setRecordedVoice,
  stopClips,
} from "../clipPlayer";

// Hoisted above the import by vitest.
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
const settings = vi.hoisted(() => new Map<string, string>());
vi.mock("../../storage/store", () => ({
  store: { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: string) => settings.set(k, v) },
}));

type Listener = (s: { didJustFinish: boolean }) => void;

/** A stand-in player: `behaviour` decides what happens when it's asked to play. */
function fakeAudio(behaviour: (key: string) => "finishes" | "stalls" | "seek-fails" | number) {
  const played: string[] = [];
  const paused: string[] = [];
  const module = {
    setAudioModeAsync: vi.fn(() => Promise.resolve()),
    createAudioPlayer: vi.fn((source: number) => {
      const key = `clip-${source}`;
      let listener: Listener | null = null;
      return {
        addListener: (_e: string, l: Listener) => {
          listener = l;
          return { remove: () => (listener = null) };
        },
        seekTo: () => (behaviour(key) === "seek-fails" ? Promise.reject(new Error("seek")) : Promise.resolve()),
        play: () => {
          played.push(key);
          const b = behaviour(key);
          if (b === "finishes") setTimeout(() => listener?.({ didJustFinish: true }), 200);
          // A number: finishes after that many ms of playing.
          if (typeof b === "number") setTimeout(() => listener?.({ didJustFinish: true }), b);
        },
        pause: () => paused.push(key),
      };
    }),
  };
  return { module, played, paused };
}

const SOURCES = { emma: { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 }, george: { a: 11, b: 12, c: 13, d: 14, e: 15, f: 16 } };

describe("EMER clips fail fast (PM's review of #174)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    stopClips();
    vi.useRealTimers();
    setAudioForTests(null, null);
  });

  it("plays every clip in turn when all finish", async () => {
    const audio = fakeAudio(() => "finishes");
    setAudioForTests(audio.module as never, SOURCES);
    const result = playEmerClips(["a", "b", "c"]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await result).toBe("played");
    expect(audio.played).toEqual(["clip-1", "clip-2", "clip-3"]);
  });

  it("gives up on a stalled clip after EMER_CLIP_MAX_MS, not 3 s per clip, and stops it", async () => {
    // Six clips (TEST-1 is Tango Echo Sierra Tango one + the phrase): the second stalls.
    const audio = fakeAudio((k) => (k === "clip-2" ? "stalls" : "finishes"));
    setAudioForTests(audio.module as never, SOURCES);
    let done: string | null = null;
    void playEmerClips(["a", "b", "c", "d", "e", "f"]).then((r) => (done = r));
    await vi.advanceTimersByTimeAsync(200 + EMER_CLIP_MAX_MS + 50);
    expect(done).toBe("failed");
    // The rest aren't played: nothing of the callsign plays twice.
    expect(audio.played).toEqual(["clip-1", "clip-2"]);
    expect(audio.paused).toContain("clip-2");
  });

  it("lets a clip longer than 1.5 s finish (v2's longest, 'needs urgent assistance', is 1.593 s)", async () => {
    expect(EMER_CLIP_MAX_MS).toBeGreaterThanOrEqual(2500);
    const audio = fakeAudio((k) => (k === "clip-2" ? 1593 : "finishes"));
    setAudioForTests(audio.module as never, SOURCES);
    let done: string | null = null;
    void playEmerClips(["a", "b"]).then((r) => (done = r));
    await vi.advanceTimersByTimeAsync(200 + 1593 + 10);
    expect(done).toBe("played");
  });

  it("times a clip from when it starts playing, not from before it's wound back", async () => {
    const audio = fakeAudio(() => 2200);
    // Winding back takes 1 s before playing starts.
    const slowSeek = {
      ...audio.module,
      createAudioPlayer: (source: number) => {
        const p = audio.module.createAudioPlayer(source);
        return { ...p, seekTo: () => new Promise<void>((r) => setTimeout(r, 1000)) };
      },
    };
    setAudioForTests(slowSeek as never, SOURCES);
    let done: string | null = null;
    void playEmerClips(["a"]).then((r) => (done = r));
    await vi.advanceTimersByTimeAsync(1000 + 2200 + 10);
    expect(done).toBe("played");
  });

  it("is cancelled, not failed, when stopped by mute, and says so at once", async () => {
    const audio = fakeAudio(() => "stalls");
    setAudioForTests(audio.module as never, SOURCES);
    let done: string | null = null;
    void playEmerClips(["a", "b"]).then((r) => (done = r));
    await vi.advanceTimersByTimeAsync(100);
    stopClips();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe("cancelled");
    expect(audio.played).toEqual(["clip-1"]);
  });

  it("treats a failed seek as a failed start: nothing plays from the wrong place", async () => {
    const audio = fakeAudio(() => "seek-fails");
    setAudioForTests(audio.module as never, SOURCES);
    const result = playEmerClips(["a", "b"]);
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toBe("failed");
    expect(audio.played).toEqual([]);
  });

  it("says no at once when a clip has no file", async () => {
    setAudioForTests(fakeAudio(() => "finishes").module as never, { emma: {}, george: {} });
    const result = playEmerClips(["missing"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(await result).toBe("failed");
  });
});

describe("Emma by default, George when chosen", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    stopClips();
    settings.clear();
    vi.useRealTimers();
    setAudioForTests(null, null);
  });

  it("plays Emma's clips when nothing is chosen, George's once he is", async () => {
    const audio = fakeAudio(() => "finishes");
    setAudioForTests(audio.module as never, SOURCES);
    expect(recordedVoice()).toBe("emma");
    const first = playEmerClips(["a"]);
    await vi.advanceTimersByTimeAsync(500);
    expect(await first).toBe("played");
    setRecordedVoice("george");
    expect(recordedVoice()).toBe("george");
    const second = playEmerClips(["a"]);
    await vi.advanceTimersByTimeAsync(500);
    expect(await second).toBe("played");
    expect(audio.played).toEqual(["clip-1", "clip-11"]);
    setRecordedVoice("emma");
    expect(settings.get("recordedVoice")).toBe("");
  });
});

describe("Emma on the web app (5 Dec 2026)", () => {
  // "Turn left now." is a recorded phrase, in both voices.
  const WEB_SOURCES = { emma: { "turn-left-now": 1 }, george: { "turn-left-now": 11 } };
  beforeEach(() => {
    vi.useFakeTimers();
    settings.clear();
  });
  afterEach(() => {
    stopClips();
    vi.useRealTimers();
    setAudioForTests(null, null);
    setPlatformForTests(null);
  });

  it("uses the voice until a tap has woken Web Audio, then plays Emma's clip", async () => {
    const audio = fakeAudio(() => "finishes");
    setAudioForTests(audio.module as never, WEB_SOURCES);
    setPlatformForTests("web", false);
    expect(playPromptClip("Turn left now.", () => {}, () => {})).toBe(false);
    expect(await playEmerClips(["turn-left-now"])).toBe("failed");
    setPlatformForTests("web", true);
    const done = vi.fn();
    const failed = vi.fn();
    expect(playPromptClip("Turn left now.", done, failed)).toBe(true);
    await vi.advanceTimersByTimeAsync(WEB_START_MS + 500);
    expect(audio.played).toEqual(["clip-1"]);
    expect(done).toHaveBeenCalledTimes(1);
    expect(failed).not.toHaveBeenCalled();
  });

  it("uses the voice quickly, and from then on, when the browser blocks the clip", async () => {
    const audio = fakeAudio(() => "stalls");
    setAudioForTests(audio.module as never, WEB_SOURCES);
    setPlatformForTests("web", true);
    const failed = vi.fn();
    expect(playPromptClip("Turn left now.", () => {}, failed)).toBe(true);
    await vi.advanceTimersByTimeAsync(WEB_START_MS + 10);
    expect(failed).toHaveBeenCalledTimes(1);
    // No second wait: straight to the voice.
    expect(playPromptClip("Turn left now.", () => {}, () => {})).toBe(false);
  });

  it("is Emma when nothing is stored, and George only when chosen", () => {
    expect(recordedVoice()).toBe("emma");
    setRecordedVoice("george");
    expect(recordedVoice()).toBe("george");
    setRecordedVoice("emma");
    expect(recordedVoice()).toBe("emma");
  });
});

describe("directions stitched from Emma's phrases (5 Dec 2026)", () => {
  const SOURCES2 = { emma: { "you-have-arrived": 1, "its-on-the-left": 2, "turn-left": 3 }, george: {} };
  beforeEach(() => {
    vi.useFakeTimers();
    settings.clear();
  });
  afterEach(() => {
    stopClips();
    vi.useRealTimers();
    setAudioForTests(null, null);
  });

  it("plays the phrases one after another, then says it's done", async () => {
    const audio = fakeAudio(() => "finishes");
    setAudioForTests(audio.module as never, SOURCES2 as never);
    const done = vi.fn();
    const failed = vi.fn();
    expect(playPromptClips(["you-have-arrived", "its-on-the-left"], done, failed)).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(audio.played).toEqual(["clip-1", "clip-2"]);
    expect(done).toHaveBeenCalledTimes(1);
    expect(failed).not.toHaveBeenCalled();
  });

  it("leaves it to the phone's voice when a phrase isn't recorded yet", () => {
    const audio = fakeAudio(() => "finishes");
    setAudioForTests(audio.module as never, SOURCES2 as never);
    // "turn-left" is still a silent placeholder until the PM's recordings arrive.
    expect(playPromptClips(["in-200-yards", "turn-left"], () => {}, () => {})).toBe(false);
    expect(audio.played).toEqual([]);
  });

  it("a phrase that stalls: the rest stop, and the phone's voice says the whole prompt", async () => {
    const audio = fakeAudio((k) => (k === "clip-2" ? "stalls" : "finishes"));
    setAudioForTests(audio.module as never, SOURCES2 as never);
    const failed = vi.fn();
    playPromptClips(["you-have-arrived", "its-on-the-left"], () => {}, failed);
    await vi.advanceTimersByTimeAsync(4000);
    expect(failed).toHaveBeenCalledTimes(1);
  });
});
