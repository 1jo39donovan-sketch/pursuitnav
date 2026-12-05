// Between the phone app and the car's screen (Android Auto now, CarPlay
// later). The navigation screen publishes what it shows; the bridge (in
// CarSync.tsx) adds the team's EMERs and sends the car-screen model to the
// native car module whenever it changes. No native module (the web app, iPhone
// for now, tests): nothing is sent.
import { requireOptionalNativeModule } from "expo";

import type { CarInput, CarScreen } from "./carScreen";

type Nav = CarInput["nav"];
let nav: Nav = null;
const listeners = new Set<() => void>();

/** The navigation screen's state for the car; null when not navigating. */
export function publishCarNav(next: Nav) {
  nav = next;
  for (const l of [...listeners]) l();
}
export function carNav(): Nav {
  return nav;
}
export function subscribeCarNav(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

interface CarModule {
  setScreen(json: string): void;
  addListener(event: "onAcknowledge", cb: (e: { id: string }) => void): { remove(): void };
}

let native: CarModule | null | undefined;
function car(): CarModule | null {
  if (native === undefined) {
    try {
      native = requireOptionalNativeModule<CarModule>("BlueRouteCar");
    } catch {
      native = null;
    }
  }
  return native;
}

/** Sends the car screen. Only when something on it has changed: the car limits how often it redraws. */
let last = "";
export function sendCarScreen(screen: CarScreen) {
  const m = car();
  if (!m) return;
  const json = JSON.stringify(screen);
  if (json === last) return;
  last = json;
  m.setScreen(json);
}

/** "Acknowledge" pressed on the car for an EMER. */
export function onCarAcknowledge(cb: (id: string) => void): () => void {
  const sub = car()?.addListener("onAcknowledge", (e) => cb(e.id));
  return () => sub?.remove();
}

/** For tests. */
export function setCarModuleForTests(m: CarModule | null) {
  native = m;
  last = "";
}
