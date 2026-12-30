import { describe, expect, it } from "vitest";

import { drivingHolds, DUTY, modeFor, type DrivingMode } from "../drivingHold";

function fake(fail = false) {
  const calls: string[] = [];
  return {
    calls,
    service: {
      start: async () => {
        calls.push("start");
        if (fail) throw new Error("not now");
      },
      stop: async () => {
        calls.push("stop");
      },
    },
  };
}

describe("driving service holds", () => {
  it("starts with the first holder and stops with the last", async () => {
    const f = fake();
    const h = drivingHolds(f.service);
    await h.hold("navigate");
    await h.hold("pursuit");
    await h.release("navigate");
    expect(f.calls).toEqual(["start"]);
    await h.release("pursuit");
    expect(f.calls).toEqual(["start", "stop"]);
    expect(h.running).toBe(false);
  });

  it("a quick leave and come back doesn't stop it", async () => {
    const f = fake();
    const h = drivingHolds(f.service);
    void h.hold("navigate");
    void h.release("navigate");
    await h.hold("navigate");
    expect(f.calls.at(-1)).toBe("start");
    expect(h.running).toBe(true);
  });

  it("carries on without it when Android says no", async () => {
    const f = fake(true);
    const h = drivingHolds(f.service);
    await h.hold("navigate");
    expect(h.running).toBe(false);
    await h.release("navigate");
    expect(f.calls).toEqual(["start"]);
  });
});

describe("iPhone", () => {
  it("changes between driving and duty without stopping, as it can't start again with the screen locked", async () => {
    const calls: string[] = [];
    const h = drivingHolds({
      changesInPlace: true,
      start: async (mode) => void calls.push(mode),
      stop: async () => void calls.push("stop"),
    });
    await h.hold(DUTY);
    await h.hold("navigate");
    await h.release("navigate");
    expect(calls).toEqual(["duty", "drive", "duty"]);
    await h.release(DUTY);
    expect(calls).toEqual(["duty", "drive", "duty", "stop"]);
  });
});

it("a start or stop that failed is put right at the next check", async () => {
  let works = false;
  const calls: string[] = [];
  const act = (name: string) => async () => {
    if (!works) throw new Error("not now");
    calls.push(name);
  };
  let failures = 0;
  const h = drivingHolds({ start: act("start"), stop: act("stop"), failed: () => void failures++ });
  await h.hold(DUTY);
  expect(failures).toBe(1);
  expect(h.running).toBe(false);
  works = true;
  await h.check();
  await h.check();
  expect(calls).toEqual(["start"]);
  works = false;
  await h.release(DUTY);
  expect(h.running).toBe(true);
  works = true;
  await h.check();
  expect(calls).toEqual(["start", "stop"]);
});

describe("on duty", () => {
  function modes() {
    const calls: string[] = [];
    return {
      calls,
      service: {
        start: async (mode: DrivingMode) => {
          calls.push(`start:${mode}`);
        },
        stop: async () => {
          calls.push("stop");
        },
      },
    };
  }

  it("driving beats duty", () => {
    expect(modeFor(new Set())).toBeNull();
    expect(modeFor(new Set([DUTY]))).toBe("duty");
    expect(modeFor(new Set([DUTY, "navigate"]))).toBe("drive");
    expect(modeFor(new Set(["pursuit"]))).toBe("drive");
  });

  it("switches to precise GPS for directions and back to duty after", async () => {
    const f = modes();
    const h = drivingHolds(f.service);
    await h.hold(DUTY);
    await h.hold("navigate");
    expect(h.mode).toBe("drive");
    await h.release("navigate");
    expect(h.mode).toBe("duty");
    await h.release(DUTY);
    expect(h.running).toBe(false);
    expect(f.calls).toEqual(["start:duty", "stop", "start:drive", "stop", "start:duty", "stop"]);
  });

  it("stays driving when duty ends mid-route", async () => {
    const f = modes();
    const h = drivingHolds(f.service);
    await h.hold("navigate");
    await h.hold(DUTY);
    await h.release(DUTY);
    expect(f.calls).toEqual(["start:drive"]);
  });
});

describe("a service left from before", () => {
  it("is stopped when nobody wants it", async () => {
    const f = fake();
    const h = drivingHolds(f.service);
    await h.clearLeftover();
    expect(f.calls).toEqual(["stop"]);
  });

  it("isn't stopped once something has started it", async () => {
    const f = fake();
    const h = drivingHolds(f.service);
    void h.hold("navigate");
    await h.clearLeftover();
    expect(f.calls).toEqual(["start"]);
    expect(h.running).toBe(true);
  });
});
