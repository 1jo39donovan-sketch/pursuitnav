import { describe, expect, it, vi } from "vitest";

import { carNav, onCarAcknowledge, publishCarNav, sendCarScreen, setCarModuleForTests, subscribeCarNav } from "../carBridge";
import { carScreen } from "../carScreen";

// Hoisted above the imports by vitest.
vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));

describe("the bridge to the car's screen", () => {
  it("sends the screen to the car module only when it changes (the car limits redraws)", () => {
    const setScreen = vi.fn();
    setCarModuleForTests({ setScreen, addListener: () => ({ remove() {} }) });
    const s = carScreen({ nav: null, emers: [], acknowledged: new Set(), now: 0 });
    sendCarScreen(s);
    sendCarScreen({ ...s });
    expect(setScreen).toHaveBeenCalledTimes(1);
    sendCarScreen({ ...s, badge: "BLUE LIGHT · 1" });
    expect(setScreen).toHaveBeenCalledTimes(2);
    expect(JSON.parse(setScreen.mock.calls[1][0]).badge).toBe("BLUE LIGHT · 1");
  });

  it("passes an EMER acknowledged on the car back to the app", () => {
    let fire: (e: { id: string }) => void = () => {};
    setCarModuleForTests({ setScreen: () => {}, addListener: (_e, cb) => ((fire = cb), { remove() {} }) });
    const got: string[] = [];
    const off = onCarAcknowledge((id) => got.push(id));
    fire({ id: "e1" });
    expect(got).toEqual(["e1"]);
    off();
  });

  it("with no car module (web app, iPhone for now), does nothing", () => {
    setCarModuleForTests(null);
    expect(() => sendCarScreen(carScreen({ nav: null, emers: [], acknowledged: new Set(), now: 0 }))).not.toThrow();
    expect(onCarAcknowledge(() => {})).toBeTypeOf("function");
  });

  it("the navigation screen publishes its state, and clears it when navigation ends", () => {
    const seen = vi.fn();
    const off = subscribeCarNav(seen);
    publishCarNav(null);
    expect(carNav()).toBeNull();
    expect(seen).toHaveBeenCalledTimes(1);
    off();
  });
});
