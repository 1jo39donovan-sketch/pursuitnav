import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HOLD_TO_SEND_MS, HoldPress } from "../holdPress";

const make = () => {
  const held = vi.fn();
  const early = vi.fn();
  return { held, early, p: new HoldPress({ held, early }) };
};

describe("a hold", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("sends once by itself when it's been held, still down", () => {
    const { p, held, early } = make();
    p.press();
    vi.advanceTimersByTime(HOLD_TO_SEND_MS);
    expect(held).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3000);
    // Letting go is neither a second send, a tap, nor "too soon".
    expect(p.isTap()).toBe(false);
    p.release();
    expect(p.isTap()).toBe(false);
    expect(held).toHaveBeenCalledTimes(1);
    expect(early).not.toHaveBeenCalled();
  });

  it("counts a person's 2 seconds", () => {
    expect(HOLD_TO_SEND_MS).toBeLessThan(2000);
  });

  it("says so when let go too soon, and sends nothing", () => {
    const { p, held, early } = make();
    p.press();
    vi.advanceTimersByTime(1200);
    p.release();
    expect(early).toHaveBeenCalledTimes(1);
    expect(p.isTap()).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(held).not.toHaveBeenCalled();
  });

  it("a tap is a tap, whether the press is told before or after the release", () => {
    const { p, held, early } = make();
    p.press();
    vi.advanceTimersByTime(120);
    expect(p.isTap()).toBe(true);
    p.release();
    expect(p.isTap()).toBe(true);
    expect(early).not.toHaveBeenCalled();
    expect(held).not.toHaveBeenCalled();
  });

  it("a screen reader's press, with no touch, is a tap", () => {
    const { p } = make();
    expect(p.isTap()).toBe(true);
  });

  it("held long enough while the app was too busy to notice: sent on letting go", () => {
    const { p, held, early } = make();
    p.press(50_000);
    p.release(52_000);
    expect(held).toHaveBeenCalledTimes(1);
    expect(early).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5000);
    expect(held).toHaveBeenCalledTimes(1);
  });

  it("can be tried again straight away, and stops with its button", () => {
    const { p, held } = make();
    p.press();
    vi.advanceTimersByTime(900);
    p.release();
    p.press();
    vi.advanceTimersByTime(HOLD_TO_SEND_MS);
    p.release();
    expect(held).toHaveBeenCalledTimes(1);
    p.press();
    p.cancel();
    vi.advanceTimersByTime(5000);
    expect(held).toHaveBeenCalledTimes(1);
  });
});
