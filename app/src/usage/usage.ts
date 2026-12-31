// Wires usage counting into the app (see events.ts for what's counted).
import { getRandomBytes } from "expo-crypto";
import Constants from "expo-constants";
import { AppState } from "react-native";

import { serverJson, setClientHooks } from "../api/http";
import { API_URL } from "../config";
import { store } from "../storage/store";
import { startCheckIns } from "./checkIn";
import { count, EVIDENCE_KEY, hasPending, installId, pending, resetInstallId, sent, type Pending, type UsageEvent } from "./events";

const randomHex = () => Array.from(getRandomBytes(16), (b) => b.toString(16).padStart(2, "0")).join("");
const APP_VERSION = Constants.expoConfig?.version ?? "unknown";

let sending = false;

/** The crew can switch usage counting off (Session → Privacy and data): then no install ID goes anywhere. */
const OFF_KEY = "usageOff";
export const usageOn = () => store.getSetting(OFF_KEY) !== "1";
export function setUsageOn(on: boolean) {
  store.setSetting(OFF_KEY, on ? "0" : "1");
  if (!on) setEvidenceOn(false);
}

/**
 * "Share my counts as evidence": off unless the crew turns it on. Usage may be
 * counted without asking only to improve BlueRoute; showing the counts to
 * anyone else needs a yes (server/src/usage.ts).
 */
const EVIDENCE_ON_KEY = "usageEvidenceOn";
export const evidenceOn = () => usageOn() && store.getSetting(EVIDENCE_ON_KEY) === "1";
export function setEvidenceOn(on: boolean) {
  store.setSetting(EVIDENCE_ON_KEY, on ? "1" : "0");
  // Only what's counted from here on; and once off, nothing still waiting goes.
  store.setSetting(EVIDENCE_KEY, "{}");
}

function tally(event: UsageEvent) {
  if (!usageOn()) return;
  count(store, event);
  if (evidenceOn()) count(store, event, EVIDENCE_KEY);
}

/** What a report holds. With evidence on, that part is always there, so the server knows how many phones agreed. */
const reportBody = (events: Pending, evidence: Pending | null) => JSON.stringify(evidence ? { events, evidence } : { events });

/** Sends counted events, if there are any (or `checkIn`: sent even with none) and nothing's already on its way. */
async function flush(checkIn = false) {
  const report = pending(store);
  const evidence = evidenceOn() ? pending(store, EVIDENCE_KEY) : null;
  if (sending || !API_URL || !usageOn() || !(checkIn || hasPending(report) || (evidence && hasPending(evidence)))) return;
  sending = true;
  try {
    const res = await serverJson(
      `${API_URL}/v1/usage`,
      { method: "POST", headers: { "content-type": "application/json" }, body: reportBody(report, evidence) },
      { uncounted: true },
    );
    if (res.ok) {
      sent(store, report);
      if (evidence) sent(store, evidence, EVIDENCE_KEY);
    }
  } catch {
    // No signal: they're kept for next time.
  } finally {
    sending = false;
  }
}

/** Once, at start-up: every request carries the install ID and app version from now on. */
export function startUsage() {
  setClientHooks({
    // Switched off: only the app version, which every request needs to be answered right.
    headers: (): Record<string, string> =>
      usageOn() ? { "x-install-id": installId(store, randomHex), "x-app-version": APP_VERSION } : { "x-app-version": APP_VERSION },
    onTimeout: () => tally("timeout"),
    onAnswer: () => void flush(),
  });
  tally("open");
  startCheckIns({
    onScreen: () => AppState.currentState === "active",
    onChange: (changed) => void AppState.addEventListener("change", changed),
    allowed: () => Boolean(API_URL) && usageOn(),
    // Often an empty report: the headers every request carries are the check-in. No signal: the next one will do.
    send: () => void flush(true),
  });
}

/** A navigation or pursuit session started. */
export function recordEvent(event: Exclude<UsageEvent, "timeout">) {
  if (!usageOn()) return;
  tally(event);
  void flush();
}

/** Counted, and sent with the next answered request: nothing extra goes out while an EMER or message is on its way. */
export const noteEvent = (event: UsageEvent) => tally(event);

export const currentInstallId = () => installId(store, randomHex);
export const newInstallId = () => resetInstallId(store, randomHex);
