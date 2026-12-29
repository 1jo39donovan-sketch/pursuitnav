import { beforeEach, describe, expect, it, vi } from "vitest";

import { rankVoices, say } from "../speaker";

const speech = vi.hoisted(() => ({
  speak: vi.fn(),
  stop: vi.fn(() => Promise.resolve()),
  // Safari's voice list can never arrive: speaking mustn't wait for it.
  getAvailableVoicesAsync: vi.fn(() => new Promise(() => {})),
}));
vi.mock("expo-speech", () => speech);
vi.mock("../../storage/store", () => ({ store: { getSetting: () => null, setSetting: () => {} } }));
// Recorded clips: none by default; a test can say one played.
const clip = vi.hoisted(() => ({
  play: vi.fn((_text: string, _done: () => void, _failed: () => void) => false),
  stop: vi.fn(),
  many: vi.fn((_keys: readonly string[], _done: () => void, _failed: () => void) => false),
  emer: vi.fn((_keys: readonly string[]) => Promise.resolve<"played" | "failed" | "cancelled">("failed")),
}));
vi.mock("../clipPlayer", () => ({
  recordedVoice: () => "emma",
  prepareClips: () => {},
  playPromptClips: (keys: readonly string[], done: () => void, failed: () => void) => clip.many(keys, done, failed),
  playPromptClip: (text: string, done: () => void, failed: () => void) => clip.play(text, done, failed),
  stopClips: () => clip.stop(),
  playEmerClips: (keys: readonly string[]) => clip.emer(keys),
}));

describe("choosing a voice", () => {
  it("puts the phone's best British voices first and leaves out novelty voices", () => {
    const ranked = rankVoices([
      { identifier: "com.apple.voice.compact.en-GB.Daniel", name: "Daniel", language: "en-GB", quality: "Default" },
      { identifier: "com.apple.voice.premium.en-GB.Malcolm", name: "Malcolm (Premium)", language: "en-GB" },
      {
        identifier: "com.apple.voice.enhanced.en-GB.Serena",
        name: "Serena (Enhanced)",
        language: "en-GB",
        quality: "Enhanced",
      },
      { identifier: "com.apple.speech.synthesis.voice.Zarvox", name: "Zarvox", language: "en-GB" },
      { identifier: "com.apple.voice.compact.en-US.Samantha", name: "Samantha", language: "en-US" },
    ]);
    expect(ranked.map((v) => v.name)).toEqual(["Malcolm (Premium)", "Serena (Enhanced)", "Daniel"]);
  });

  const chrome = [
    { identifier: "Google UK English Female", name: "Google UK English Female", language: "en-GB" },
    { identifier: "Google UK English Male", name: "Google UK English Male", language: "en-GB" },
    { identifier: "Daniel", name: "Daniel", language: "en-GB" },
  ];

  it("with Emma (the default), prefers Chrome's female British voice, so prompts with no clip sound like her", () => {
    expect(rankVoices(chrome, { prefer: "female" }).map((v) => v.name)).toEqual([
      "Google UK English Female",
      "Google UK English Male",
      "Daniel",
    ]);
  });

  it("with George, prefers the male one", () => {
    expect(rankVoices(chrome, { prefer: "male" }).map((v) => v.name)).toEqual([
      "Google UK English Male",
      "Google UK English Female",
      "Daniel",
    ]);
  });

  it("prefers a female voice on an iPhone and Android with Emma, without beating a better-quality voice", () => {
    const iphone = rankVoices(
      [
        { identifier: "com.apple.voice.enhanced.en-GB.Daniel", name: "Daniel (Enhanced)", language: "en-GB" },
        { identifier: "com.apple.voice.enhanced.en-GB.Serena", name: "Serena (Enhanced)", language: "en-GB" },
        { identifier: "com.apple.voice.premium.en-GB.Malcolm", name: "Malcolm (Premium)", language: "en-GB" },
      ],
      { prefer: "female" },
    );
    expect(iphone.map((v) => v.name)).toEqual(["Malcolm (Premium)", "Serena (Enhanced)", "Daniel (Enhanced)"]);
    const android = rankVoices(
      [
        { identifier: "en-gb-x-gbd-local", name: "en-gb-x-gbd-local", language: "en-GB", quality: "Enhanced" },
        { identifier: "en-gb-x-gbc-local", name: "en-gb-x-gbc-local", language: "en-GB", quality: "Enhanced" },
      ],
      { prefer: "female" },
    );
    expect(android[0]!.name).toBe("en-gb-x-gbc-local");
  });

  it("falls back to other English when the phone has no British voice", () => {
    expect(rankVoices([{ identifier: "x", name: "Samantha", language: "en-US" }]).map((v) => v.name)).toEqual([
      "Samantha",
    ]);
  });

  it("offers a voice Safari lists twice only once", () => {
    const ranked = rankVoices([
      { identifier: "Daniel", name: "Daniel", language: "en-GB" },
      { identifier: "Daniel-2", name: "Daniel", language: "en-GB" },
    ]);
    expect(ranked).toHaveLength(1);
  });
});

describe("speaking", () => {
  beforeEach(() => speech.speak.mockClear());

  it("speaks at once, even when the phone never lists its voices", () => {
    say("Turn left onto Clapham Road.", "urgent");
    expect(speech.speak).toHaveBeenCalledTimes(1);
    expect(speech.speak.mock.calls[0]?.[0]).toBe("Turn left onto Clapham Road.");
  });

  it("carries on if the phone never says a prompt finished", () => {
    vi.useFakeTimers();
    say("Re-routing.", "urgent");
    vi.advanceTimersByTime(12_000);
    say("In 200 yards, turn right.");
    expect(speech.speak).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});

describe("natural or basic voice", () => {
  it("knows when the phone only has its basic, robotic voice (9 Nov: Daniel)", async () => {
    const { hasNaturalVoice, rankVoices } = await import("../speaker");
    const basic = rankVoices([{ identifier: "com.apple.voice.compact.en-GB.Daniel", name: "Daniel", language: "en-GB" }]);
    expect(hasNaturalVoice(basic)).toBe(false);
    const premium = rankVoices([
      { identifier: "com.apple.voice.compact.en-GB.Daniel", name: "Daniel", language: "en-GB" },
      { identifier: "com.apple.voice.premium.en-GB.Serena", name: "Serena (Premium)", language: "en-GB" },
    ]);
    expect(premium[0]!.name).toBe("Serena (Premium)");
    expect(hasNaturalVoice(premium)).toBe(true);
  });
});

describe("Android voices", () => {
  // As expo-speech lists them on an Android phone with Google's speech engine:
  // identifier = name, quality "Enhanced" or "Default", "-local" or "-network".
  const android = [
    { identifier: "en-gb-x-gba-network", name: "en-gb-x-gba-network", language: "en-GB", quality: "Enhanced" },
    { identifier: "en-gb-x-gba-local", name: "en-gb-x-gba-local", language: "en-GB", quality: "Enhanced" },
    { identifier: "en-gb-x-rjs-local", name: "en-gb-x-rjs-local", language: "en-GB", quality: "Default" },
    { identifier: "en-gb-x-gbd-network", name: "en-gb-x-gbd-network", language: "en-GB", quality: "Enhanced" },
    { identifier: "en-us-x-sfg-local", name: "en-us-x-sfg-local", language: "en-US", quality: "Enhanced" },
  ];

  it("puts an Enhanced voice on the phone first, then Enhanced network voices, then Default", () => {
    expect(rankVoices(android).map((v) => v.name)).toEqual([
      "en-gb-x-gba-local",
      "en-gb-x-gba-network",
      "en-gb-x-gbd-network",
      "en-gb-x-rjs-local",
    ]);
  });

  it("leaves network voices out with no signal", () => {
    expect(rankVoices(android, { online: false }).map((v) => v.name)).toEqual(["en-gb-x-gba-local", "en-gb-x-rjs-local"]);
  });

  it("says truthfully whether the best is natural", async () => {
    const { hasNaturalVoice } = await import("../speaker");
    expect(hasNaturalVoice(rankVoices(android))).toBe(true);
    const basicOnly = rankVoices([
      { identifier: "en-gb-x-rjs-local", name: "en-gb-x-rjs-local", language: "en-GB", quality: "Default" },
    ]);
    expect(hasNaturalVoice(basicOnly)).toBe(false);
  });

  it("keeps iPhone Premium above Enhanced with the Android rules added", () => {
    const ios = [
      { identifier: "com.apple.voice.enhanced.en-GB.Martha", name: "Martha (Enhanced)", language: "en-GB", quality: "Enhanced" },
      { identifier: "com.apple.voice.premium.en-GB.Malcolm", name: "Malcolm (Premium)", language: "en-GB" },
      { identifier: "com.apple.voice.compact.en-GB.Daniel", name: "Daniel", language: "en-GB", quality: "Default" },
    ];
    expect(rankVoices(ios, { online: false }).map((v) => v.name)).toEqual([
      "Malcolm (Premium)",
      "Martha (Enhanced)",
      "Daniel",
    ]);
  });
});

describe("recorded clips", () => {
  it("plays a recorded clip instead of the voice, and tells the recorder which path spoke", async () => {
    const { onSpeech } = await import("../speaker");
    const events: string[] = [];
    onSpeech((state, text, by) => events.push(`${state}:${by.path}:${text}`));
    speech.speak.mockClear();
    let finish = () => {};
    clip.play.mockImplementationOnce((_t, done) => {
      finish = done;
      return true;
    });
    say("Turn left now.", "urgent");
    finish();
    expect(speech.speak).not.toHaveBeenCalled();
    expect(events).toEqual(["start:clip:Turn left now.", "done:clip:Turn left now."]);
    // No clip (or it won't play): the phone's voice, at once.
    events.length = 0;
    say("Turn left onto Clapham Road.", "urgent");
    expect(speech.speak).toHaveBeenCalledTimes(1);
    onSpeech(null);
  });
});

describe("clips and the queue (PM's review of #174)", () => {
  beforeEach(() => {
    speech.speak.mockClear();
    speech.stop.mockClear();
    clip.stop.mockClear();
    clip.play.mockReset();
    clip.play.mockImplementation(() => false);
  });

  it("an urgent prompt stops a clip, and the clip's late 'done' can't end or skip the new prompt", async () => {
    const { hush } = await import("../speaker");
    hush();
    let staleDone = () => {};
    clip.play.mockImplementationOnce((_t, done) => {
      staleDone = done;
      return true;
    });
    say("Re-routing.");
    say("Turn right onto Union Road.", "urgent");
    expect(clip.stop).toHaveBeenCalled();
    expect(speech.speak).toHaveBeenCalledTimes(1);
    // A routine prompt now waits behind the urgent one...
    say("In 300 yards, keep left.");
    expect(speech.speak).toHaveBeenCalledTimes(1);
    // ...and the stopped clip finishing late doesn't let it start over it.
    staleDone();
    expect(speech.speak).toHaveBeenCalledTimes(1);
    hush();
  });

  it("hush stops clips as well as the voice", async () => {
    const { hush } = await import("../speaker");
    clip.play.mockImplementationOnce(() => true);
    say("Turn left now.", "urgent");
    hush();
    expect(clip.stop).toHaveBeenCalled();
    expect(speech.stop).toHaveBeenCalled();
  });

  it("a clip that fails falls back to the phone's voice at once", async () => {
    const { hush } = await import("../speaker");
    hush();
    let fail = () => {};
    clip.play.mockImplementationOnce((_t, _done, failed) => {
      fail = failed;
      return true;
    });
    say("Turn left now.", "urgent");
    expect(speech.speak).not.toHaveBeenCalled();
    fail();
    expect(speech.speak).toHaveBeenCalledTimes(1);
    expect(speech.speak.mock.calls[0]?.[0]).toBe("Turn left now.");
    hush();
  });

  it("an EMER stops what's being said first, and falls back to the voice if its clips fail", async () => {
    const { announceEmer, hush } = await import("../speaker");
    hush();
    speech.getAvailableVoicesAsync.mockImplementationOnce(() => Promise.resolve([]));
    say("In 300 yards, turn left onto Clapham Road.");
    speech.stop.mockClear();
    clip.stop.mockClear();
    clip.emer.mockImplementationOnce(() => Promise.resolve("failed"));
    await announceEmer(["phonetic-november", "needs-urgent-assistance"], "November, needs urgent assistance");
    expect(speech.stop).toHaveBeenCalled();
    expect(clip.stop).toHaveBeenCalled();
    expect(speech.speak.mock.calls.at(-1)?.[0]).toBe("November, needs urgent assistance");
  });

  it("an EMER from clips holds other prompts until it's done", async () => {
    const { announceEmer, hush } = await import("../speaker");
    hush();
    let finish = (_r: "played" | "failed" | "cancelled") => {};
    clip.emer.mockImplementationOnce(() => new Promise((r) => (finish = r)));
    const emer = announceEmer(["phonetic-november", "needs-urgent-assistance"], "November, needs urgent assistance");
    speech.speak.mockClear();
    say("Turn left now.", "urgent");
    expect(speech.speak).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(clip.emer).toHaveBeenCalled());
    finish("played");
    await emer;
    expect(speech.speak.mock.calls[0]?.[0]).toBe("Turn left now.");
    hush();
  });
});

describe("an EMER sounds in order: beeps, then the callsign (Josh, PM's review of #174)", () => {
  beforeEach(() => {
    speech.speak.mockClear();
    clip.emer.mockReset();
  });

  it("plays the three beeps in full before the callsign, and says nothing else in between", async () => {
    const { announceEmer, hush } = await import("../speaker");
    hush();
    const order: string[] = [];
    let beepsDone = () => {};
    const beeps = () =>
      new Promise<void>((r) => {
        order.push("beeps");
        beepsDone = r;
      });
    clip.emer.mockImplementationOnce(async () => {
      order.push("callsign clips");
      return "played";
    });
    const emer = announceEmer(["phonetic-charlie", "needs-urgent-assistance"], "Charlie, needs urgent assistance.", beeps);
    // A direction arriving during the beeps waits.
    say("Turn left now.", "urgent");
    expect(speech.speak).not.toHaveBeenCalled();
    expect(order).toEqual(["beeps"]);
    beepsDone();
    await emer;
    expect(order).toEqual(["beeps", "callsign clips"]);
    // Then the direction.
    expect(speech.speak.mock.calls[0]?.[0]).toBe("Turn left now.");
    hush();
  });

  it("after the beeps, the phone's voice says the callsign once if the clips fail", async () => {
    const { announceEmer, hush } = await import("../speaker");
    hush();
    speech.getAvailableVoicesAsync.mockImplementationOnce(() => Promise.resolve([]));
    clip.emer.mockImplementationOnce(() => Promise.resolve("failed"));
    await announceEmer(["phonetic-charlie", "needs-urgent-assistance"], "Charlie, needs urgent assistance.", async () => {});
    expect(speech.speak.mock.calls.map((c) => c[0])).toEqual(["Charlie, needs urgent assistance."]);
    hush();
  });

  it("mute during an EMER ends it quietly: no phone voice, and later prompts are said", async () => {
    const { announceEmer, hush } = await import("../speaker");
    hush();
    clip.stop.mockClear();
    let resolveClips = (_r: "played" | "failed" | "cancelled") => {};
    clip.emer.mockImplementationOnce(() => new Promise((r) => (resolveClips = r)));
    const emer = announceEmer(["phonetic-charlie", "needs-urgent-assistance"], "Charlie, needs urgent assistance.");
    await vi.waitFor(() => expect(clip.emer).toHaveBeenCalled());
    hush();
    expect(clip.stop).toHaveBeenCalled();
    // The clip player reports the stopped sequence as cancelled.
    resolveClips("cancelled");
    await emer;
    expect(speech.speak).not.toHaveBeenCalled();
    say("In 300 yards, keep left.");
    expect(speech.speak.mock.calls[0]?.[0]).toBe("In 300 yards, keep left.");
    hush();
  });

  it("mute during the beeps stops the beeps too, and nothing else starts", async () => {
    const { addStopHook, announceEmer, hush } = await import("../speaker");
    hush();
    const beepsStopped = vi.fn();
    addStopHook(beepsStopped);
    let beepsDone = () => {};
    const emer = announceEmer(
      ["phonetic-charlie", "needs-urgent-assistance"],
      "Charlie, needs urgent assistance.",
      () => new Promise<void>((r) => (beepsDone = r)),
    );
    beepsStopped.mockClear();
    hush();
    expect(beepsStopped).toHaveBeenCalled();
    beepsDone();
    await emer;
    expect(clip.emer).not.toHaveBeenCalled();
    expect(speech.speak).not.toHaveBeenCalled();
    say("Turn right now.", "urgent");
    expect(speech.speak.mock.calls[0]?.[0]).toBe("Turn right now.");
    hush();
  });

  it("mute during the beeps ends the EMER before any callsign", async () => {
    const { announceEmer, hush } = await import("../speaker");
    hush();
    let beepsDone = () => {};
    const emer = announceEmer(["phonetic-charlie"], "Charlie, needs urgent assistance.", () => new Promise<void>((r) => (beepsDone = r)));
    hush();
    beepsDone();
    await emer;
    expect(clip.emer).not.toHaveBeenCalled();
    expect(speech.speak).not.toHaveBeenCalled();
    say("Turn right now.", "urgent");
    expect(speech.speak.mock.calls[0]?.[0]).toBe("Turn right now.");
    hush();
  });
});
