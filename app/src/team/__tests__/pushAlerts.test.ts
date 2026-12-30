import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { keepPushOn, nextAt, OFF_TRIES, PUSH_REASON, pushToken, TELL_EVERY_MS, TELL_RETRY_MS, turnPushOff } from "../pushAlerts";

const deps = (o: { granted?: boolean; canAsk?: boolean; allows?: boolean }) => ({
  permission: vi.fn(async () => ({ granted: !!o.granted, canAsk: !!o.canAsk })),
  explain: vi.fn(async () => {}),
  request: vi.fn(async () => !!o.allows),
  token: vi.fn(async () => "ABCDEF"),
});

describe("asking for push alerts (iPhone)", () => {
  it("says why, then asks; a yes gives the token", async () => {
    const d = deps({ canAsk: true, allows: true });
    expect(await pushToken(d)).toBe("abcdef");
    expect(d.explain).toHaveBeenCalledWith(PUSH_REASON);
  });
  it("already allowed: doesn't ask again", async () => {
    const d = deps({ granted: true });
    expect(await pushToken(d)).toBe("abcdef");
    expect(d.request).not.toHaveBeenCalled();
  });
  it("refused, now or before: no token, and no more asking", async () => {
    expect(await pushToken(deps({ canAsk: true }))).toBeNull();
    const d = deps({});
    expect(await pushToken(d)).toBeNull();
    expect(d.explain).not.toHaveBeenCalled();
  });
});

describe("keeping push alerts on", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("tries again soon after a failure, then every 10 minutes, until stopped", async () => {
    const tell = vi.fn<(t: string) => Promise<void>>().mockRejectedValueOnce(new Error("no signal")).mockResolvedValue();
    const stop = keepPushOn(async () => "token", tell);
    await vi.advanceTimersByTimeAsync(TELL_RETRY_MS);
    expect(tell).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(TELL_EVERY_MS);
    expect(tell).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(TELL_EVERY_MS * 3);
    expect(tell).toHaveBeenCalledTimes(3);
  });

  it("signing off is told again until it gets through, and no longer once signed on again", async () => {
    const tell = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("no signal")).mockResolvedValue();
    turnPushOff(tell);
    await vi.advanceTimersByTimeAsync(TELL_RETRY_MS * 5);
    expect(tell).toHaveBeenCalledTimes(2);
    const never = vi.fn(() => Promise.reject(new Error("no signal")));
    turnPushOff(never);
    await vi.advanceTimersByTimeAsync(TELL_RETRY_MS * OFF_TRIES * 2);
    expect(never).toHaveBeenCalledTimes(OFF_TRIES);
    never.mockClear();
    const stop = turnPushOff(never);
    await vi.advanceTimersByTimeAsync(0);
    stop();
    await vi.advanceTimersByTimeAsync(TELL_RETRY_MS * 5);
    expect(never).toHaveBeenCalledTimes(1);
  });

  it("numbers requests in order even if the clock goes back", () => {
    const a = nextAt(5_000_000_000_000);
    expect(nextAt(1)).toBe(a + 1);
  });

  it("signed off while waiting for the token: nothing is sent", async () => {
    const tell = vi.fn(async () => {});
    let give = (_: string) => {};
    keepPushOn(() => new Promise((r) => (give = r)), tell)();
    give("token");
    await vi.advanceTimersByTimeAsync(0);
    expect(tell).not.toHaveBeenCalled();
  });
});

it("leaves Google's push code out of the Android build", () => {
  const pkg = JSON.parse(readFileSync(join(__dirname, "..", "..", "..", "package.json"), "utf8"));
  expect(pkg.expo.autolinking.android.exclude).toEqual(["expo-notifications"]);
});
