import { beforeEach, describe, expect, it, vi } from "vitest";

import { askNotifications, NOTIFY_REASON, resetNotifyAsked, type NotifyDeps } from "../notifyPermission";

// Hoisted above the imports by vitest.
vi.mock("react-native", () => ({
  Alert: { alert: vi.fn() },
  PermissionsAndroid: { PERMISSIONS: {}, RESULTS: { GRANTED: "granted" } },
  Platform: { OS: "ios", Version: 0 },
}));


function deps(over: Partial<NotifyDeps> = {}) {
  const calls: string[] = [];
  const d: NotifyDeps = {
    os: "android",
    api: 33,
    granted: async () => false,
    explain: async (reason) => {
      calls.push(`explain:${reason}`);
    },
    request: async () => {
      calls.push("request");
      return true;
    },
    ...over,
  };
  return { d, calls };
}

describe("asking for notifications (Android 13+)", () => {
  beforeEach(() => resetNotifyAsked());

  it("gives the one-line reason, then asks", async () => {
    const { d, calls } = deps();
    expect(await askNotifications(d)).toBe("allowed");
    expect(calls).toEqual([`explain:${NOTIFY_REASON}`, "request"]);
    expect(NOTIFY_REASON.split("\n")).toHaveLength(1);
  });

  it("asks only once a launch, even if refused", async () => {
    const first = deps({ request: async () => false });
    expect(await askNotifications(first.d)).toBe("refused");
    const again = deps();
    expect(await askNotifications(again.d)).toBe("asked-before");
    expect(again.calls).toEqual([]);
  });

  it("doesn't ask when already allowed", async () => {
    const { d, calls } = deps({ granted: async () => true });
    expect(await askNotifications(d)).toBe("granted");
    expect(calls).toEqual([]);
  });

  it("doesn't ask on Android 12 and earlier, iOS or the web", async () => {
    for (const over of [{ api: 32 }, { os: "ios" }, { os: "web" }]) {
      const { d, calls } = deps(over);
      expect(await askNotifications(d)).toBe("not-needed");
      expect(calls).toEqual([]);
    }
  });

  it("never throws, so directions still start", async () => {
    const { d } = deps({
      request: async () => {
        throw new Error("no activity");
      },
    });
    expect(await askNotifications(d)).toBe("refused");
  });
});
