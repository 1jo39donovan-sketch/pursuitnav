// Wires usage counting into the app (see events.ts for what's counted).
import { getRandomBytes } from "expo-crypto";
import Constants from "expo-constants";
import { AppState, Platform } from "react-native";

import { serverJson, setClientHooks } from "../api/http";
import { API_URL } from "../config";
import { store } from "../storage/store";
import { startCheckIns } from "./checkIn";
import { answered, count, EVIDENCE_KEY, EVIDENCE_ON_KEY, hasPending, installId, pending, PENDING_KEY, resetInstallId, sent, stillToAsk, type Pending, type UsageEvent } from "./events";
import { clearUsed, countUsed, pendingUsed, sentUsed, setup, type Feature, type Used } from "./used";

const randomHex = () => Array.from(getRandomBytes(16), (b) => b.toString(16).padStart(2, "0")).join("");
const APP_VERSION = Constants.expoConfig?.version ?? "unknown";

/**
 * A browser driven by a test, or an Android emulator: not a crew, so it isn't
 * counted, and its version says so (the server counts routes by itself).
 * An iPhone simulator can't be told apart here; ours use a local server.
 */
const TEST_RUN =
  Platform.OS === "web"
    ? globalThis.navigator?.webdriver === true
    : Platform.OS === "android" && /sdk_gphone|emulator/i.test(`${Platform.constants.Model} ${Platform.constants.Fingerprint}`);
const VERSION_SENT = TEST_RUN ? `${APP_VERSION}+test` : APP_VERSION;
const counting = () => usageOn() && !TEST_RUN;

let sending = false;

/** The crew can switch usage counting off (Session → Privacy and data): then no install ID goes anywhere. */
const OFF_KEY = "usageOff";
export const usageOn = () => store.getSetting(OFF_KEY) !== "1";
export function setUsageOn(on: boolean) {
  store.setSetting(OFF_KEY, on ? "0" : "1");
  if (on) return;
  setEvidenceOn(false);
  // Nothing still waiting goes, now or if it's switched on again.
  store.setSetting(PENDING_KEY, "{}");
  clearUsed(store);
  setupNoted = "";
}

/**
 * "Share my counts as evidence": off unless the crew says yes, to the question on Session or here. Usage may be
 * counted without asking only to improve BlueRoute; showing the counts to
 * anyone else needs a yes (server/src/usage.ts).
 */
export const evidenceOn = () => usageOn() && store.getSetting(EVIDENCE_ON_KEY) === "1";
function setEvidenceOn(on: boolean) {
  store.setSetting(EVIDENCE_ON_KEY, on ? "1" : "0");
  // Only what's counted from here on; and once off, nothing still waiting goes.
  store.setSetting(EVIDENCE_KEY, "{}");
}

/** The question on Session, asked once. Using the switch in Account answers it too. */
export const askEvidence = () => Boolean(API_URL) && usageOn() && stillToAsk(store);
export function answerEvidence(yes: boolean) {
  setEvidenceOn(yes);
  answered(store);
}

function tally(event: UsageEvent) {
  if (!counting()) return;
  count(store, event);
  if (evidenceOn()) count(store, event, EVIDENCE_KEY);
}

/** A feature was used: counted, and sent with the next report. */
export function noteFeature(feature: Feature) {
  if (counting()) countUsed(store, "feature", feature);
}

/** A route was asked for. The borough it goes to, and nothing finer. */
export function noteRouteTo(borough: string | null) {
  if (counting() && borough) countUsed(store, "route", borough);
}

/** The areas picked and settings on, once a day and again when they change. */
let setupNoted = "";
function noteSetup() {
  const now = setup(store);
  const key = JSON.stringify([new Date().toISOString().slice(0, 10), now]);
  if (key === setupNoted) return;
  setupNoted = key;
  for (const b of now.filter) countUsed(store, "filter", b);
  for (const s of now.setting) countUsed(store, "setting", s);
}

/** What a report holds. With evidence on, that part is always there, so the server knows how many phones agreed. */
const reportBody = (events: Pending, used: Used, evidence: Pending | null) =>
  JSON.stringify({ events, used, platform: Platform.OS, ...(evidence ? { evidence } : {}) });

/** Sends counted events, if there are any (or `checkIn`: sent even with none) and nothing's already on its way. */
async function flush(checkIn = false) {
  const report = pending(store);
  const used = pendingUsed(store);
  const evidence = evidenceOn() ? pending(store, EVIDENCE_KEY) : null;
  if (sending || !API_URL || !counting() || !(checkIn || hasPending(report) || (evidence && hasPending(evidence)))) return;
  sending = true;
  try {
    const res = await serverJson(
      `${API_URL}/v1/usage`,
      { method: "POST", headers: { "content-type": "application/json" }, body: reportBody(report, used, evidence) },
      { uncounted: true },
    );
    if (res.ok) {
      sent(store, report);
      sentUsed(store, used);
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
      counting() ? { "x-install-id": installId(store, randomHex), "x-app-version": VERSION_SENT } : { "x-app-version": VERSION_SENT },
    onTimeout: () => tally("timeout"),
    onAnswer: () => void flush(),
  });
  tally("open");
  startCheckIns({
    onScreen: () => AppState.currentState === "active",
    onChange: (changed) => void AppState.addEventListener("change", changed),
    allowed: () => Boolean(API_URL) && counting(),
    // Often an empty report: the headers every request carries are the check-in. No signal: the next one will do.
    send: () => {
      noteSetup();
      void flush(true);
    },
  });
}

/** A navigation or pursuit session started. */
export function recordEvent(event: Exclude<UsageEvent, "timeout">) {
  if (!counting()) return;
  tally(event);
  void flush();
}

/** Counted, and sent with the next answered request: nothing extra goes out while an EMER or message is on its way. */
export const noteEvent = (event: UsageEvent) => tally(event);

export const currentInstallId = () => installId(store, randomHex);
export const newInstallId = () => resetInstallId(store, randomHex);
