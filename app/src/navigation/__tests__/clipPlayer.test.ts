import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EMER_CLIP_MAX_MS, playEmerClips, setAudioForTests, stopClips } from "../clipPlayer";

// Hoisted above the import by vitest.
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../../storage/store", () => ({ store: { getSetting: () => null, setSetting: () => {} } }));

type Listener = (s: { didJustFinish: boolean }) => void;

/** A stand-in player: `behaviour` decides what happens when it's asked to play. */
function fakeAudio(behaviour: (key: string) => "finishes" | "stalls" | "seek-fails") {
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
          if (behaviour(key) === "finishes") setTimeout(() => listener?.({ didJustFinish: true }), 200);
        },
        pause: () => paused.push(key),
      };
    }),
  };
  return { module, played, paused };
}

const SOURCES = { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 };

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
    expect(await result).toBe(true);
    expect(audio.played).toEqual(["clip-1", "clip-2", "clip-3"]);
  });

  it("gives up on a stalled clip after EMER_CLIP_MAX_MS, not 3 s per clip, and stops it", async () => {
    // Six clips (TEST-1 is T E S T 1 + the phrase): the second stalls.
    const audio = fakeAudio((k) => (k === "clip-2" ? "stalls" : "finishes"));
    setAudioForTests(audio.module as never, SOURCES);
    let done: boolean | null = null;
    void playEmerClips(["a", "b", "c", "d", "e", "f"]).then((r) => (done = r));
    await vi.advanceTimersByTimeAsync(200 + EMER_CLIP_MAX_MS + 50);
    expect(done).toBe(false);
    expect(audio.played).toEqual(["clip-1", "clip-2"]);
    expect(audio.paused).toContain("clip-2");
  });

  it("treats a failed seek as a failed start: nothing plays from the wrong place", async () => {
    const audio = fakeAudio(() => "seek-fails");
    setAudioForTests(audio.module as never, SOURCES);
    const result = playEmerClips(["a", "b"]);
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toBe(false);
    expect(audio.played).toEqual([]);
  });

  it("says no at once when a clip has no file", async () => {
    setAudioForTests(fakeAudio(() => "finishes").module as never, {});
    const result = playEmerClips(["missing"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(await result).toBe(false);
  });
});
