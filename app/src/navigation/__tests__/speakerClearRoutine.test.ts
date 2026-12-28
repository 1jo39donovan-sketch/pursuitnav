// Opening or closing navigation drops routine prompts but never cuts off an
// EMER that's sounding (review of 27 Dec 2026, finding 3).
import { beforeEach, describe, expect, it, vi } from "vitest";

import { announceEmer, clearRoutine, hush, say } from "../speaker";

const speech = vi.hoisted(() => ({
  speak: vi.fn(),
  stop: vi.fn(() => Promise.resolve()),
  getAvailableVoicesAsync: vi.fn(() => new Promise(() => {})),
}));
vi.mock("expo-speech", () => speech);
vi.mock("../../storage/store", () => ({ store: { getSetting: () => null, setSetting: () => {} } }));
const clip = vi.hoisted(() => ({ stop: vi.fn() }));
vi.mock("../clipPlayer", () => ({
  recordedVoice: () => "emma",
  prepareClips: () => {},
  playPromptClips: () => false,
  playPromptClip: () => false,
  stopClips: () => clip.stop(),
  playEmerClips: () => new Promise(() => {}),
}));

describe("clearRoutine", () => {
  beforeEach(() => {
    hush();
    vi.clearAllMocks();
  });

  it("stops routine speech", () => {
    clearRoutine();
    expect(speech.stop).toHaveBeenCalled();
  });

  it("leaves an EMER that's sounding alone", async () => {
    let beepsDone: () => void = () => {};
    void announceEmer(null, "Alpha one needs urgent assistance", () => new Promise<void>((ok) => (beepsDone = ok)));
    vi.clearAllMocks();
    clearRoutine();
    expect(speech.stop).not.toHaveBeenCalled();
    expect(clip.stop).not.toHaveBeenCalled();
    // Still sounding: a routine prompt now waits rather than speaking over it.
    say("Turn left.");
    expect(speech.speak).not.toHaveBeenCalled();
    beepsDone();
  });
});
