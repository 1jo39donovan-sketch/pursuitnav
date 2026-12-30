import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setOffScreen } from "../../location/fixClock";
import { joinedLength, joinStartsMs } from "../clipJoin";
import { teamMessageClips } from "../teamClips";
import { CLIP_SAMPLES } from "../clipLengths";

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
  soundOffScreen,
  stopClips,
} from "../clipPlayer";

// Hoisted above the import by vitest.
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
const settings = vi.hoisted(() => new Map<string, string>());
vi.mock("../../storage/store", () => ({
  store: { getSetting: (k: string) => settings.get(k) ?? null, setSetting: (k: string, v: string) => settings.set(k, v) },
}));

type Listener = (s: { didJustFinish?: boolean; playing?: boolean }) => void;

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

  it("plays routine clips on Android whatever the ringer mode, but follows the iPhone's silent switch", () => {
    const audio = fakeAudio(() => "finishes");
    setAudioForTests(audio.module as never, WEB_SOURCES);
    setPlatformForTests("android");
    playPromptClip("Turn left now.", () => {}, () => {});
    expect(audio.module.setAudioModeAsync).toHaveBeenLastCalledWith({ playsInSilentMode: true, shouldPlayInBackground: true });
    stopClips();
    setPlatformForTests("ios");
    playPromptClip("Turn left now.", () => {}, () => {});
    expect(audio.module.setAudioModeAsync).toHaveBeenLastCalledWith({ playsInSilentMode: false, shouldPlayInBackground: false });
  });

  it("iPhone, off screen: directions are said whatever the silent switch, in a mode iOS allows", () => {
    // expo-audio refuses background sound that follows the switch (AudioUtils.swift), and it was ignored (review, 30 Dec 2026).
    const audio = fakeAudio(() => "finishes");
    const modes = audio.module.setAudioModeAsync as unknown as ReturnType<typeof vi.fn>;
    setAudioForTests(audio.module as never, WEB_SOURCES);
    setPlatformForTests("ios");
    // Locking with nothing being said changes nothing; mid-direction, it carries on.
    soundOffScreen(false);
    expect(modes).not.toHaveBeenCalled();
    playPromptClip("Turn left now.", () => {}, () => {});
    soundOffScreen(false);
    expect(modes).toHaveBeenLastCalledWith({ playsInSilentMode: true, shouldPlayInBackground: true });
    setOffScreen(true);
    playPromptClip("Turn left now.", () => {}, () => {});
    setOffScreen(false);
    expect(modes).toHaveBeenLastCalledWith({ playsInSilentMode: true, shouldPlayInBackground: true });
    for (const [m] of modes.mock.calls) expect(!m.playsInSilentMode && m.shouldPlayInBackground).toBe(false);
    stopClips();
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

describe("directions and EMERs joined with no gap on a phone (PM, 5 Dec: crackles and breaks)", () => {
  const SOURCES2 = { emma: { "you-have-arrived": 1, "its-on-the-left": 2, "in-200-yards": 3, "turn-left": 4 }, george: {} };
  const ms = (k: string) => (CLIP_SAMPLES.emma[k]! / 24000) * 1000;

  /** A phone's player: plays for its clip's exact length, and records when each starts and stops, and its volume. */
  function timedAudio(stall?: string) {
    const log: { key: string; at: number }[] = [];
    const volumes: string[] = [];
    const paused: string[] = [];
    const playingNow = new Set<string>();
    const keyOf: Record<number, string> = { 1: "you-have-arrived", 2: "its-on-the-left", 3: "in-200-yards", 4: "turn-left" };
    const module = {
      setAudioModeAsync: vi.fn(() => Promise.resolve()),
      createAudioPlayer: vi.fn((source: number) => {
        const key = keyOf[source]!;
        let listener: Listener | null = null;
        let t: ReturnType<typeof setTimeout> | undefined;
        const player = {
          set volume(v: number) {
            volumes.push(`${key} ${v}`);
          },
          addListener: (_e: string, l: Listener) => {
            listener = l;
            return { remove: () => (listener = null) };
          },
          seekTo: () => Promise.resolve(),
          play: () => {
            log.push({ key, at: Date.now() });
            playingNow.add(key);
            if (key !== stall)
              t = setTimeout(() => {
                playingNow.delete(key);
                listener?.({ didJustFinish: true });
              }, ms(key));
          },
          pause: () => {
            clearTimeout(t);
            playingNow.delete(key);
            paused.push(key);
          },
        };
        return player;
      }),
    };
    return { module, log, volumes, paused, playingNow };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    settings.clear();
  });
  afterEach(() => {
    stopClips();
    vi.useRealTimers();
    setAudioForTests(null, null);
  });

  it("starts each word 5 ms (120 samples) before the one before ends, by its exact length", async () => {
    const audio = timedAudio();
    setAudioForTests(audio.module as never, SOURCES2 as never);
    const done = vi.fn();
    expect(playPromptClips(["in-200-yards", "turn-left"], done, () => {})).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    const [a, b] = audio.log;
    expect(a!.key).toBe("in-200-yards");
    expect(b!.key).toBe("turn-left");
    // Timers are whole milliseconds: within one of the exact join.
    expect(Math.abs(b!.at - a!.at - joinStartsMs([CLIP_SAMPLES.emma["in-200-yards"]!, 1])[1]!)).toBeLessThanOrEqual(1);
    expect(joinStartsMs([CLIP_SAMPLES.emma["in-200-yards"]!, 1])[1]).toBeCloseTo(ms("in-200-yards") - 5, 6);
    expect(done).toHaveBeenCalledTimes(1);
    // Played as supplied: no volume or gain change anywhere in normal playback.
    expect(audio.volumes).toEqual([]);
  });

  it("an EMER's words are joined the same way", async () => {
    const audio = timedAudio();
    setAudioForTests(audio.module as never, SOURCES2 as never);
    const result = playEmerClips(["you-have-arrived", "its-on-the-left"]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe("played");
    expect(audio.log[1]!.at - audio.log[0]!.at).toBeCloseTo(ms("you-have-arrived") - 5, -0.5);
  });

  it("a word that stalls: the rest stop, and the phone's voice says the whole prompt", async () => {
    const audio = timedAudio("its-on-the-left");
    setAudioForTests(audio.module as never, SOURCES2 as never);
    const failed = vi.fn();
    playPromptClips(["you-have-arrived", "its-on-the-left"], () => {}, failed);
    await vi.advanceTimersByTimeAsync(8000);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(audio.playingNow.size).toBe(0);
  });

  it("a word with no file: nothing plays, and the phone's voice says it", () => {
    const audio = timedAudio();
    setAudioForTests(audio.module as never, { emma: { "turn-left": 4 }, george: {} } as never);
    expect(playPromptClips(["in-200-yards", "turn-left"], () => {}, () => {})).toBe(false);
    expect(audio.log).toEqual([]);
  });

  it("hush fades out over about 5 ms, leaves nothing playing, and the next prompt plays normally", async () => {
    const audio = timedAudio();
    setAudioForTests(audio.module as never, SOURCES2 as never);
    playPromptClips(["in-200-yards", "turn-left"], () => {}, () => {});
    await vi.advanceTimersByTimeAsync(100);
    stopClips();
    // Faded, not cut: lowered, then silent, then paused, then its volume put back.
    expect(audio.volumes).toEqual(["in-200-yards 0.4"]);
    expect(audio.paused).toEqual([]);
    await vi.advanceTimersByTimeAsync(6);
    expect(audio.volumes).toEqual(["in-200-yards 0.4", "in-200-yards 0", "in-200-yards 1"]);
    expect(audio.paused).toEqual(["in-200-yards"]);
    expect(audio.playingNow.size).toBe(0);
    // The second word was never started.
    await vi.advanceTimersByTimeAsync(3000);
    expect(audio.log.map((l) => l.key)).toEqual(["in-200-yards"]);
    const done = vi.fn();
    playPromptClips(["you-have-arrived"], done, () => {});
    await vi.advanceTimersByTimeAsync(3000);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("joined length: the clips' exact lengths less 120 samples per join", () => {
    const lengths = ["in-200-yards", "turn-left", "then", "turn-right"].map((k) => CLIP_SAMPLES.emma[k]!);
    expect(joinedLength(lengths, 120)).toBe(lengths.reduce((a, b) => a + b, 0) - 3 * 120);
  });
});

describe("a word said twice in one prompt on a phone (PM, 5 Dec: repeats cut off)", () => {
  const KEYS = [
    "phonetic-charlie",
    "phonetic-november",
    "phonetic-one",
    "shift-earlies",
    "needs-urgent-assistance",
    "in-300-yards",
    "turn-left",
    "then",
    "turn-right",
    "keep-left",
    "team-message-from",
    "go-to-the-location-on-your-screen",
  ];
  const SOURCES3 = { emma: Object.fromEntries(KEYS.map((k, i) => [k, i + 1])), george: {} };
  const ms = (k: string) => (CLIP_SAMPLES.emma[k]! / 24000) * 1000;

  /**
   * Each player plays its clip for the clip's exact length; logs starts and ends
   * per instance. `firstPlayMs`: how long a player takes to be heard the first
   * time, though it says it's playing at once, as Android's do.
   */
  function pooledAudio(firstPlayMs = 0) {
    const events: string[] = [];
    const len = (k: string) => (CLIP_SAMPLES[recordedVoice()][k]! / 24000) * 1000;
    let made = 0;
    const removed: number[] = [];
    const live = new Set<number>();
    const module = {
      setAudioModeAsync: vi.fn(() => Promise.resolve()),
      createAudioPlayer: vi.fn((source: number) => {
        const key = KEYS[source - 1]!;
        const id = ++made;
        let listener: Listener | null = null;
        let t: ReturnType<typeof setTimeout> | undefined;
        let playingNow = false;
        let heardAt: number | null = null;
        let slow = firstPlayMs;
        return {
          id,
          get playing() {
            return playingNow;
          },
          get currentTime() {
            return heardAt == null ? 0 : Math.min(len(key), Math.max(0, Date.now() - heardAt)) / 1000;
          },
          duration: 0,
          set volume(_v: number) {},
          addListener: (_e: string, l: Listener) => {
            listener = l;
            return { remove: () => (listener = null) };
          },
          seekTo: () => {
            // Winding back a player that's mid-word would cut it off.
            if (playingNow) events.push(`CUT ${key}#${id}`);
            heardAt = null;
            return Promise.resolve();
          },
          play: () => {
            events.push(`start ${key}#${id} @${Date.now()}`);
            playingNow = true;
            live.add(id);
            heardAt = Date.now() + slow;
            listener?.({ playing: true });
            t = setTimeout(() => {
              playingNow = false;
              live.delete(id);
              events.push(`end ${key}#${id}`);
              listener?.({ didJustFinish: true });
            }, slow + len(key));
            slow = 0;
          },
          pause: () => {
            if (heardAt != null && Date.now() < heardAt + len(key) - 40) events.push(`LOST ${key}#${id}`);
            clearTimeout(t);
            playingNow = false;
            live.delete(id);
          },
          remove: () => removed.push(id),
        };
      }),
    };
    return { module, events, removed, live, made: () => made };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    settings.clear();
  });
  afterEach(() => {
    stopClips();
    vi.useRealTimers();
    setAudioForTests(null, null);
  });

  it("CN11E: 'one one' plays both in full, in order, on separate players, released afterwards", async () => {
    const audio = pooledAudio();
    setAudioForTests(audio.module as never, SOURCES3 as never);
    const keys = ["phonetic-charlie", "phonetic-november", "phonetic-one", "phonetic-one", "shift-earlies", "needs-urgent-assistance"];
    const result = playEmerClips(keys);
    await vi.advanceTimersByTimeAsync(8000);
    expect(await result).toBe("played");
    expect(audio.events.some((e) => e.startsWith("CUT"))).toBe(false);
    const starts = audio.events.filter((e) => e.startsWith("start")).map((e) => e.split(" ")[1]!.split("#")[0]);
    expect(starts).toEqual(keys);
    const ones = audio.events.filter((e) => e.startsWith("start phonetic-one")).map((e) => e.split("#")[1]!.split(" ")[0]);
    expect(new Set(ones).size).toBe(2);
    // Each "one" ends in full.
    expect(audio.events.filter((e) => e.startsWith("end phonetic-one"))).toHaveLength(2);
    // The repeat's own player is released; nothing is left playing.
    await vi.advanceTimersByTimeAsync(100);
    expect(audio.removed).toEqual([Number(ones[1])]);
    expect(audio.live.size).toBe(0);
  });

  it("a word slow to be heard the first time is said in full, and the next waits for it", async () => {
    // Android emulator, 29 Dec 2026: the first EMER after opening the app lost
    // its shortest words, screen on or locked.
    const audio = pooledAudio(300);
    setAudioForTests(audio.module as never, SOURCES3 as never);
    const keys = ["phonetic-charlie", "phonetic-november", "phonetic-one", "phonetic-one", "shift-earlies", "needs-urgent-assistance"];
    const result = playEmerClips(keys);
    await vi.advanceTimersByTimeAsync(10000);
    expect(await result).toBe("played");
    expect(audio.events.filter((e) => /^(LOST|CUT)/.test(e))).toEqual([]);
    const starts = audio.events.filter((e) => e.startsWith("start"));
    expect(starts.map((e) => e.split(" ")[1]!.split("#")[0])).toEqual(keys);
    const at = starts.map((e) => Number(e.split("@")[1]));
    for (let i = 1; i < keys.length; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThanOrEqual(ms(keys[i - 1]!) + 300 - 40);
  });

  it("'then' twice in a direction: every word in full and in order", async () => {
    const audio = pooledAudio();
    setAudioForTests(audio.module as never, SOURCES3 as never);
    const keys = ["in-300-yards", "turn-left", "then", "turn-right", "then", "keep-left"];
    const done = vi.fn();
    expect(playPromptClips(keys, done, () => {})).toBe(true);
    await vi.advanceTimersByTimeAsync(10000);
    expect(done).toHaveBeenCalledTimes(1);
    expect(audio.events.some((e) => e.startsWith("CUT"))).toBe(false);
    expect(audio.events.filter((e) => e.startsWith("start")).map((e) => e.split(" ")[1]!.split("#")[0])).toEqual(keys);
    expect(audio.events.filter((e) => e.startsWith("end then"))).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(100);
    expect(audio.removed).toHaveLength(1);
  });

  it("the next word starts by the exact length, not when the player reports finishing", async () => {
    const audio = pooledAudio();
    setAudioForTests(audio.module as never, SOURCES3 as never);
    playPromptClips(["in-300-yards", "turn-left"], () => {}, () => {});
    await vi.advanceTimersByTimeAsync(5000);
    const at = audio.events.filter((e) => e.startsWith("start")).map((e) => Number(e.split("@")[1]));
    expect(Math.abs(at[1]! - at[0]! - (ms("in-300-yards") - 5))).toBeLessThanOrEqual(1);
  });

  it("a team message from CN11E: every phrase in full, in order, each 5 ms before the last ends (George's long line included)", async () => {
    const audio = pooledAudio();
    setAudioForTests(audio.module as never, { emma: SOURCES3.emma, george: SOURCES3.emma } as never);
    setRecordedVoice("george");
    const keys = teamMessageClips("go", "CN11E")!;
    expect(keys).toEqual([
      "team-message-from",
      "phonetic-charlie",
      "phonetic-november",
      "phonetic-one",
      "phonetic-one",
      "shift-earlies",
      "go-to-the-location-on-your-screen",
    ]);
    const done = vi.fn();
    const failed = vi.fn();
    expect(playPromptClips(keys, done, failed)).toBe(true);
    await vi.advanceTimersByTimeAsync(15000);
    expect(failed).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledTimes(1);
    expect(audio.events.some((e) => e.startsWith("CUT"))).toBe(false);
    const starts = audio.events.filter((e) => e.startsWith("start"));
    expect(starts.map((e) => e.split(" ")[1]!.split("#")[0])).toEqual(keys);
    // Each phrase starts 5 ms before the one before ends, by George's exact lengths (to the ms timers allow).
    const at = starts.map((e) => Number(e.split("@")[1]));
    const georgeMs = (k: string) => (CLIP_SAMPLES.george[k]! / 24000) * 1000;
    for (let i = 1; i < keys.length; i++) expect(Math.abs(at[i]! - at[i - 1]! - (georgeMs(keys[i - 1]!) - 5))).toBeLessThanOrEqual(1);
    // The long final line (2.64 s) ends in full, not cut by the 3 s limit.
    expect(audio.events.filter((e) => e.startsWith("end go-to-the-location-on-your-screen"))).toHaveLength(1);
    setRecordedVoice("emma");
  });

  it("hush stops every word, repeats included, and releases their players", async () => {
    const audio = pooledAudio();
    setAudioForTests(audio.module as never, SOURCES3 as never);
    const result = playEmerClips(["phonetic-one", "phonetic-one", "phonetic-one"]);
    await vi.advanceTimersByTimeAsync(ms("phonetic-one") + 50);
    stopClips();
    expect(await result).toBe("cancelled");
    await vi.advanceTimersByTimeAsync(3000);
    expect(audio.live.size).toBe(0);
    // Two repeats, two players released.
    expect(audio.removed).toHaveLength(2);
    // Nothing more starts after the hush.
    const before = audio.events.length;
    await vi.advanceTimersByTimeAsync(3000);
    expect(audio.events.length).toBe(before);
  });
});

describe("iPhone", () => {
  it("keeps the sound on between words, and starts each exactly at its start", async () => {
    setPlatformForTests("ios");
    const seekTo = vi.fn((_s: number, _before?: number, _after?: number) => Promise.resolve());
    const createAudioPlayer = vi.fn((_source: number, _options?: object) => ({
      addListener: () => ({ remove: () => {} }),
      seekTo,
      play: () => {},
      pause: () => {},
    }));
    setAudioForTests({ createAudioPlayer, setAudioModeAsync: () => Promise.resolve() } as never, { emma: { "turn-left": 1 }, george: {} });
    playPromptClips(["turn-left"], () => {}, () => {});
    await Promise.resolve();
    expect(createAudioPlayer).toHaveBeenCalledWith(1, { keepAudioSessionActive: true });
    expect(seekTo).toHaveBeenCalledWith(0, 0, 0);
    stopClips();
    setAudioForTests(null, null);
    setPlatformForTests(null);
  });
});
