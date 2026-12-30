import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CHECK_IN_MS, startCheckIns } from "../checkIn";

describe("startCheckIns", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const setup = (start = { onScreen: true, allowed: true }) => {
    const state = { ...start };
    const send = vi.fn();
    let changed = () => {};
    startCheckIns({ onScreen: () => state.onScreen, onChange: (cb) => (changed = cb), allowed: () => state.allowed, send });
    return { state, send, changed: () => changed() };
  };

  it("checks in at start and every two minutes on screen", () => {
    const { send } = setup();
    expect(send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(CHECK_IN_MS * 3);
    expect(send).toHaveBeenCalledTimes(4);
  });

  it("stops off screen, and checks in on coming back", () => {
    const { state, send, changed } = setup();
    state.onScreen = false;
    vi.advanceTimersByTime(CHECK_IN_MS * 3);
    expect(send).toHaveBeenCalledTimes(1);
    state.onScreen = true;
    changed();
    changed();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("sends nothing with usage counting switched off", () => {
    const { send } = setup({ onScreen: true, allowed: false });
    vi.advanceTimersByTime(CHECK_IN_MS * 3);
    expect(send).not.toHaveBeenCalled();
  });
});
