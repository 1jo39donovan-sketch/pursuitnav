// The phone apps play a prompt's words as one file (30 Dec 2026).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setTimersStopped } from "../../location/fixClock";
import {
  EMER_CLIP_MAX_MS,
  playEmerClips,
  playEmerInOne,
  playPromptClips,
  setAudioForTests,
  setPlatformForTests,
  stopClips,
} from "../clipPlayer";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../../storage/store", () => ({ store: { getSetting: () => null, setSetting: () => {} } }));

type Status = { didJustFinish?: boolean; error?: string };
const SOURCES = { emma: { a: 1, b: 2 }, george: {} };

function phone(finishAfter: number | null) {
  const players: { source: unknown; plays: number; removed: number; currentTime: number; volume: number }[] = [];
  const lists: unknown[][] = [];
  const module = {
    setAudioModeAsync: vi.fn(() => Promise.resolve()),
    createAudioPlayer: vi.fn((source: unknown) => {
      let tell: (s: Status) => void = () => {};
      const p = {
        source,
        plays: 0,
        removed: 0,
        currentTime: 0,
        volume: 1,
        addListener: (_: string, l: typeof tell) => ((tell = l), { remove: () => (tell = () => {}) }),
        seekTo: () => Promise.resolve(),
        play() {
          p.plays++;
          if (finishAfter == null) return;
          const began = Date.now();
          Object.defineProperty(p, "currentTime", { get: () => (Date.now() - began) / 1000 });
          setTimeout(() => tell({ didJustFinish: true }), finishAfter);
        },
        pause: vi.fn(),
        remove: () => p.removed++,
      };
      players.push(p);
      return p;
    }),
    createAudioPlaylist: vi.fn(({ sources }: { sources: unknown[] }) => {
      lists.push(sources);
      let tell: (s: Status) => void = () => {};
      return {
        addListener: (_: string, l: typeof tell) => ((tell = l), { remove: () => {} }),
        play: () => setTimeout(() => tell({ didJustFinish: true }), 100),
        pause: () => {},
        destroy: () => {},
        release: () => {},
      };
    }),
  };
  return { module, players, lists };
}
const joined = vi.fn(async () => ({ uri: "file:///1.wav", ms: 4000 }));

describe("a prompt played as one file", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    stopClips();
    setTimersStopped(false);
    setPlatformForTests(null);
    setAudioForTests(null, null);
    vi.useRealTimers();
  });

  it("uses one player for all the words, and lets it go afterwards", async () => {
    const p = phone(4000);
    setAudioForTests(p.module as never, SOURCES, joined);
    const result = playEmerClips(["a", "b"]);
    await vi.advanceTimersByTimeAsync(4100);
    expect(await result).toBe("played");
    expect(p.players.map((x) => [x.source, x.plays, x.removed])).toEqual([["file:///1.wav", 1, 1]]);
  });

  it("gives up on one that never starts as soon as on a single word, not after its whole length", async () => {
    setAudioForTests(phone(null).module as never, SOURCES, joined);
    let done: string | null = null;
    void playEmerClips(["a", "b"]).then((r) => (done = r));
    await vi.advanceTimersByTimeAsync(EMER_CLIP_MAX_MS + 50);
    expect(done).toBe("failed");
  });

  it("keeps going past that while it's still being heard", async () => {
    const p = phone(4000);
    setAudioForTests(p.module as never, SOURCES, joined);
    let done: string | null = null;
    void playEmerClips(["a", "b"]).then((r) => (done = r));
    await vi.advanceTimersByTimeAsync(3500);
    expect(done).toBeNull();
    await vi.advanceTimersByTimeAsync(600);
    expect(done).toBe("played");
  });

  it("ends quietly when muted, also while the words are being joined", async () => {
    const p = phone(4000);
    setAudioForTests(p.module as never, SOURCES, () => new Promise(() => {}));
    const early = playEmerClips(["a", "b"]);
    stopClips();
    expect(await early).toBe("cancelled");
    expect(p.players).toEqual([]);
    setAudioForTests(p.module as never, SOURCES, joined);
    const late = playEmerClips(["a", "b"]);
    await vi.advanceTimersByTimeAsync(100);
    stopClips();
    expect(await late).toBe("cancelled");
  });

  it.each([
    ["can't be made", async () => null],
    ["takes too long", () => new Promise<null>(() => {})],
  ])("plays the words one by one if the file %s", async (_why, join) => {
    const p = phone(200);
    setAudioForTests(p.module as never, SOURCES, join);
    const done = vi.fn();
    expect(playPromptClips(["a", "b"], done, vi.fn())).toBe(false); // not recorded phrases
    const result = playEmerClips(["a", "b"]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await result).toBe("played");
    expect(p.players.map((x) => x.source)).toEqual([1, 2]);
  });

  it("on a locked Android phone, plays an EMER's beeps then the one file", async () => {
    const p = phone(null);
    setPlatformForTests("android");
    setTimersStopped(true);
    setAudioForTests(p.module as never, SOURCES, joined);
    const result = playEmerInOne(9, ["a", "b"]);
    await vi.advanceTimersByTimeAsync(200);
    expect(await result).toBe("played");
    expect(p.lists).toEqual([[9, "file:///1.wav"]]);
  });
});
