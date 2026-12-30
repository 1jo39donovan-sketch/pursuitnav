import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { keepPushOn, PUSH_REASON, pushToken, TELL_EVERY_MS, TELL_RETRY_MS } from "../pushAlerts";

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
