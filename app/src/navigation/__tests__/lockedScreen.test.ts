// Android with the screen locked (review of 27 Dec 2026, findings 4, 33 and
// 37): the phone stops every JavaScript timer, but clips still report that
// they've finished and positions still arrive. Here setTimeout never fires
// until the phone is "unlocked", as on a real one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { serverJson, NoAnswerError } from "../../api/http";
import { awaiting, everyWithFixes, onTick, positionArrived, setHoldAwake, setTimersStopped, stayAwake } from "../../location/fixClock";
import { BEEPS_MS, playEmerBeeps } from "../alertSound";
import { CLIP_MAX_MS, playEmerClips, playPromptClips, setAudioForTests, setPlatformForTests, stopClips } from "../clipPlayer";
import { CLIP_SAMPLES } from "../clipLengths";
import { announceEmer, hush, say } from "../speaker";

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
const speech = vi.hoisted(() => ({
  speak: vi.fn(),
  stop: vi.fn(() => Promise.resolve()),
  getAvailableVoicesAsync: vi.fn(() => Promise.resolve([])),
}));
vi.mock("expo-speech", () => speech);
vi.mock("../../storage/store", () => ({ store: { getSetting: () => null, setSetting: () => {} } }));

// alertSound.ts loads its sound and expo-audio with require(), which vi.mock
// doesn't reach: stand-ins are given to Node's own loader.
const beeps = vi.hoisted(() => {
  const b = { make: null as null | (() => unknown), mode: vi.fn((_mode: object) => Promise.resolve()) };
  const loader = process.getBuiltinModule("module") as unknown as { _load: (id: string, ...rest: unknown[]) => unknown };
  const load = loader._load;
  loader._load = (id, ...rest) =>
    id.endsWith(".wav")
      ? 1
      : id === "expo-audio"
        ? { createAudioPlayer: () => b.make!(), setAudioModeAsync: b.mode }
        : load(id, ...rest);
  return b;
});

type Status = { currentTime?: number; didJustFinish?: boolean; playing?: boolean; error?: string | null };

let now = 0;
let timers: { at: number; fn: () => void; id: number }[] = [];
let nextId = 0;
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
/** Time passes with the screen locked: no timer fires. */
const pass = (ms: number) => (now += ms);
/** The screen comes on: every overdue timer fires at once. */
const unlock = () => {
  setTimersStopped(false);
  const due = timers.filter((t) => t.at <= now);
  timers = timers.filter((t) => t.at > now);
  for (const t of due) t.fn();
};

/** Still locked, a position gives the timers a moment (Android 14 emulator, 29 Dec 2026): the overdue ones fire. */
const moment = () => {
  const due = timers.filter((t) => t.at <= now);
  timers = timers.filter((t) => t.at > now);
  for (const t of due) t.fn();
};

/** Players that play until the test says they've finished. */
function fakePlayers() {
  const played: number[] = [];
  const paused: number[] = [];
  const volumes: number[] = [];
  const live = new Map<number, (s: Status) => void>();
  const at = new Map<number, number>();
  const module = {
    setAudioModeAsync: vi.fn((_mode: object) => Promise.resolve()),
    createAudioPlayer: vi.fn((source: number) => ({
      get currentTime() {
        return at.get(source);
      },
      set volume(v: number) {
        volumes.push(v);
      },
      addListener: (_e: string, l: (s: Status) => void) => {
        live.set(source, l);
        return { remove: () => live.delete(source) };
      },
      seekTo: () => Promise.resolve(),
      play: () => played.push(source),
      pause: () => paused.push(source),
      remove: () => {},
    })),
  };
  return { module, played, paused, volumes, tell: (source: number, s: Status) => {
      if (s.currentTime != null) at.set(source, s.currentTime);
      live.get(source)?.(s);
    } };
}

const SOURCES = { emma: { "in-200-yards": 1, "turn-left": 2, then: 3, "turn-right": 4 }, george: {} };

beforeEach(() => {
  now = 1_000_000;
  timers = [];
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.stubGlobal("setTimeout", (fn: () => void, ms = 0) => {
    timers.push({ at: now + ms, fn, id: ++nextId });
    return nextId;
  });
  vi.stubGlobal("clearTimeout", (id: number) => void (timers = timers.filter((t) => t.id !== id)));
  setPlatformForTests("android");
  setTimersStopped(true);
  speech.speak.mockClear();
});
afterEach(() => {
  hush();
  stopClips();
  setAudioForTests(null, null);
  setPlatformForTests(null);
  setTimersStopped(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("directions with the screen locked", () => {
  it("says every part of a direction, each when the one before finishes", async () => {
    const audio = fakePlayers();
    setAudioForTests(audio.module as never, SOURCES);
    const done = vi.fn();
    const failed = vi.fn();
    playPromptClips(["in-200-yards", "turn-left", "then", "turn-right"], done, failed);
    await settle();
    for (const n of [1, 2, 3, 4]) {
      expect(audio.played.at(-1)).toBe(n);
      expect(done).not.toHaveBeenCalled();
      pass(900);
      audio.tell(n, { didJustFinish: true });
      await settle();
    }
    expect(audio.played).toEqual([1, 2, 3, 4]);
    expect(done).toHaveBeenCalledTimes(1);
    expect(failed).not.toHaveBeenCalled();
  });

  it("unlocking part-way doesn't start the remaining words together", async () => {
    const audio = fakePlayers();
    setAudioForTests(audio.module as never, SOURCES);
    playPromptClips(["in-200-yards", "turn-left", "then", "turn-right"], () => {}, () => {});
    await settle();
    pass(4000);
    audio.tell(1, { didJustFinish: true });
    await settle();
    unlock();
    await settle();
    expect(audio.played).toEqual([1, 2]);
    // And the rest follow at once, with no added pause.
    audio.tell(2, { didJustFinish: true });
    await settle();
    expect(audio.played).toEqual([1, 2, 3]);
  });

  it("a word ends at its exact length, by its player's reports, not after the silence that follows it", async () => {
    const audio = fakePlayers();
    setAudioForTests(audio.module as never, SOURCES);
    playPromptClips(["then", "turn-left"], () => {}, () => {});
    await settle();
    const length = CLIP_SAMPLES.emma["then"]! / 24000;
    audio.tell(3, { playing: true, currentTime: length - 0.1 });
    await settle();
    expect(audio.played).toEqual([3]);
    audio.tell(3, { playing: true, currentTime: length - 0.01 });
    await settle();
    expect(audio.played).toEqual([3, 2]);
  });

  it("late timers don't start words over each other, or cut one off, when a word is slow to load", async () => {
    const audio = fakePlayers();
    setAudioForTests(audio.module as never, SOURCES);
    const done = vi.fn();
    playPromptClips(["in-200-yards", "turn-left", "then", "turn-right"], done, () => {});
    await settle();
    for (const n of [1, 2, 3, 4]) {
      // Asked to play, but only just heard as the timers get their moment.
      pass(1500);
      audio.tell(n, { playing: true });
      moment();
      await settle();
      expect(audio.played.at(-1)).toBe(n);
      expect(audio.paused).not.toContain(n);
      expect(done).not.toHaveBeenCalled();
      audio.tell(n, { didJustFinish: true });
      await settle();
    }
    expect(audio.played).toEqual([1, 2, 3, 4]);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("locking during the first word: its late timers don't start the rest together", async () => {
    setTimersStopped(false);
    const audio = fakePlayers();
    setAudioForTests(audio.module as never, SOURCES);
    playPromptClips(["in-200-yards", "turn-left", "then", "turn-right"], () => {}, () => {});
    await settle();
    setTimersStopped(true);
    pass(1500);
    audio.tell(1, { playing: true });
    moment();
    await settle();
    expect(audio.played).toEqual([1]);
    audio.tell(1, { didJustFinish: true });
    await settle();
    expect(audio.played).toEqual([1, 2]);
  });

  it("a phone that locks just as a word ends carries on at the next position", async () => {
    setTimersStopped(false); // The app hasn't been told yet.
    const audio = fakePlayers();
    setAudioForTests(audio.module as never, SOURCES);
    playPromptClips(["in-200-yards", "turn-left"], () => {}, () => {});
    await settle();
    pass(900);
    audio.tell(1, { didJustFinish: true });
    pass(1000);
    positionArrived();
    await settle();
    expect(audio.played).toEqual([1, 2]);
  });

  it("asks Android to keep playing when the phone locks mid-direction", () => {
    const audio = fakePlayers();
    setAudioForTests(audio.module as never, SOURCES);
    playPromptClips(["turn-left"], () => {}, () => {});
    expect(audio.module.setAudioModeAsync).toHaveBeenLastCalledWith(
      expect.objectContaining({ shouldPlayInBackground: true }),
    );
  });

  it("gives up on a stalled clip at the next position, so the voice can say it", async () => {
    const audio = fakePlayers();
    setAudioForTests(audio.module as never, SOURCES);
    const failed = vi.fn();
    playPromptClips(["turn-left"], () => {}, failed);
    await settle();
    pass(CLIP_MAX_MS - 1);
    positionArrived();
    await settle();
    expect(failed).not.toHaveBeenCalled();
    pass(1);
    positionArrived();
    await settle();
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("stops a clip that errors at once", async () => {
    const audio = fakePlayers();
    setAudioForTests(audio.module as never, SOURCES);
    const failed = vi.fn();
    playPromptClips(["turn-left"], () => {}, failed);
    await settle();
    audio.tell(2, { error: "decoder" });
    await settle();
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("cuts a direction off at once for a more urgent one, not left playing quietly", async () => {
    const audio = fakePlayers();
    setAudioForTests(audio.module as never, SOURCES);
    playPromptClips(["turn-left"], () => {}, () => {});
    await settle();
    stopClips();
    expect(audio.paused).toContain(2);
    expect(audio.volumes).toEqual([]);
  });

  it("carries on to the next direction if the phone never says one finished", () => {
    setAudioForTests(fakePlayers().module as never, { emma: {}, george: {} });
    say("Head north on Clapham Road.");
    say("Bear left onto Stockwell Road.");
    expect(speech.speak).toHaveBeenCalledTimes(1);
    // Within the time a waiting direction still counts, once the limit passes.
    pass(12_000);
    say("Bear right onto Brixton Road.");
    positionArrived();
    expect(speech.speak).toHaveBeenCalledTimes(2);
  });
});

describe("an EMER with the screen locked", () => {
  it("says the callsign when the beeps finish, then every word of it", async () => {
    let tell: (s: Status) => void = () => {};
    beeps.make = () => ({
      volume: 1,
      seekTo: () => Promise.resolve(),
      play: () => {},
      pause: () => {},
      addListener: (_e: string, l: (s: Status) => void) => {
        tell = l;
        return { remove: () => {} };
      },
    });
    const over = vi.fn();
    void playEmerBeeps().then(over);
    await settle();
    pass(960);
    expect(over).not.toHaveBeenCalled();
    tell({ didJustFinish: true });
    await settle();
    expect(over).toHaveBeenCalledTimes(1);

    const audio = fakePlayers();
    setAudioForTests(audio.module as never, SOURCES);
    const result = playEmerClips(["turn-left", "then"]);
    await settle();
    audio.tell(2, { didJustFinish: true });
    await settle();
    audio.tell(3, { didJustFinish: true });
    expect(await result).toBe("played");
    expect(audio.played).toEqual([2, 3]);
  });

  it("with the screen on, keeps the short pause after the beeps", async () => {
    setTimersStopped(false);
    const over = vi.fn();
    void playEmerBeeps().then(over);
    await settle();
    pass(BEEPS_MS - 1);
    unlock();
    await settle();
    expect(over).not.toHaveBeenCalled();
    pass(1);
    unlock();
    await settle();
    expect(over).toHaveBeenCalledTimes(1);
  });
});

describe("requests with the screen locked", () => {
  it("a request with no answer ends at the first position after its timeout", async () => {
    const hangs = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const caught = vi.fn();
    serverJson("https://x", {}, { fetchFn: hangs, timeoutMs: 8000 }).catch(caught);
    pass(7999);
    positionArrived();
    await settle();
    expect(caught).not.toHaveBeenCalled();
    pass(1);
    positionArrived();
    await settle();
    expect(caught.mock.calls[0]![0]).toBeInstanceOf(NoAnswerError);
  });
});

describe("an EMER or direction as one list for the phone's own player", () => {
  type ListStatus = { didJustFinish?: boolean; error?: unknown };
  const withLists = () => {
    const audio = fakePlayers();
    const lists: { sources: number[]; tell: (s: ListStatus) => void; ended: string[] }[] = [];
    const createAudioPlaylist = vi.fn(({ sources }: { sources: number[] }) => {
      const list = { sources, tell: (_: ListStatus) => {}, ended: [] as string[] };
      lists.push(list);
      return {
        addListener: (_: string, fn: (s: ListStatus) => void) => ((list.tell = fn), { remove: () => {} }),
        play: () => {},
        pause: () => list.ended.push("pause"),
        destroy: () => list.ended.push("destroy"),
        release: () => list.ended.push("release"),
      };
    });
    setAudioForTests({ ...audio.module, createAudioPlaylist } as never, SOURCES);
    return { audio, lists };
  };

  it("hands over the beeps and every word at once, and is done when the list is", async () => {
    const { audio, lists } = withLists();
    const beepsAlone = vi.fn(async () => {});
    const emer = announceEmer(["then", "turn-left"], "spoken", beepsAlone, 99);
    await settle();
    expect(lists.map((l) => l.sources)).toEqual([[99, 3, 2]]);
    lists[0]!.tell({ didJustFinish: true });
    await emer;
    expect(lists[0]!.ended).toEqual(["pause", "destroy", "release"]);
    expect(beepsAlone).not.toHaveBeenCalled();
    expect(audio.played).toEqual([]);
    expect(speech.speak).not.toHaveBeenCalled();
  });

  it("starts again the usual way if the list fails, or never finishes", async () => {
    for (const fail of [
      (l: { tell: (s: ListStatus) => void }) => l.tell({ error: { message: "no" } }),
      () => {
        pass(20_000);
        positionArrived();
      },
    ]) {
      const { lists } = withLists();
      const beepsAlone = vi.fn(async () => {});
      void announceEmer(["then"], "spoken", beepsAlone, 99);
      await settle();
      fail(lists[0]!);
      await settle();
      expect(beepsAlone).toHaveBeenCalledTimes(1);
      expect(lists[1]!.sources).toEqual([3]);
      hush();
    }
  });

  it("muting stops the list, and says nothing", async () => {
    const { lists } = withLists();
    const beepsAlone = vi.fn(async () => {});
    const emer = announceEmer(["then"], "spoken", beepsAlone, 99);
    await settle();
    hush();
    await emer;
    expect(lists[0]!.ended).toContain("pause");
    expect(beepsAlone).not.toHaveBeenCalled();
    expect(speech.speak).not.toHaveBeenCalled();
  });

  it("directions go as one list too, and with the screen on nothing does", async () => {
    const { audio, lists } = withLists();
    const done = vi.fn();
    playPromptClips(["in-200-yards", "turn-left"], done, () => {});
    await settle();
    expect(lists[0]!.sources).toEqual([1, 2]);
    lists[0]!.tell({ didJustFinish: true });
    await settle();
    expect(done).toHaveBeenCalledTimes(1);
    setTimersStopped(false);
    playPromptClips(["in-200-yards", "turn-left"], () => {}, () => {});
    await settle();
    expect(lists).toHaveLength(1);
    expect(audio.played).toEqual([1]);
  });
});

describe("a locked phone with no GPS", () => {
  it("a tick ends a request that hangs, and runs the next check", async () => {
    const check = vi.fn();
    const stop = everyWithFixes(15_000, check, onTick);
    const hung = serverJson("/x", {}, { fetchFn: () => new Promise(() => {}) as never }).catch((e: unknown) => e);
    pass(8_000);
    positionArrived();
    expect(await hung).toBeInstanceOf(NoAnswerError);
    expect(check).not.toHaveBeenCalled();
    pass(7_000);
    positionArrived();
    expect(check).toHaveBeenCalledTimes(1);
    stop();
  });

  it("is kept awake for a request or an unconfirmed EMER, only while locked, and never past its time", async () => {
    const hold = vi.fn();
    setHoldAwake(hold);
    let answer = (_: unknown) => {};
    const req = serverJson("/x", {}, { fetchFn: () => new Promise((r) => (answer = r)) as never });
    expect(hold).toHaveBeenLastCalledWith(12_000);
    answer({ ok: true, status: 200, headers: new Headers(), json: async () => ({}), text: async () => "{}" });
    await req;
    expect(hold).toHaveBeenLastCalledWith(0);
    // The open team link waits 30 s at a time, all shift: not for that.
    hold.mockClear();
    void serverJson("/x", {}, { timeoutMs: 30_000, fetchFn: () => new Promise(() => {}) as never }).catch(() => {});
    expect(hold).not.toHaveBeenCalled();
    // An EMER sent with the screen on, which then locks.
    setTimersStopped(false);
    stayAwake(240_000);
    expect(hold).toHaveBeenLastCalledWith(0);
    setTimersStopped(true);
    expect(hold).toHaveBeenLastCalledWith(240_000);
    expect(awaiting()).toBe(true);
    pass(240_001);
    expect(awaiting()).toBe(false);
    setHoldAwake(() => {});
  });
});
