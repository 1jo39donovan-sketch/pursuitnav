// What one Locate row shows, and whether Locate can be tapped (stress test,
// 4 Dec: rows stuck on "Asking…", a stale "No answer" about a phone that was
// open, a signed-off colleague offered Locate, extra taps silently ignored).
// Pure, so it can be tested.
import { LOCATE_WAIT_MS, type LocateStatus } from "./signals";

/** A "No answer" older than this is dropped: it said nothing about now. */
export const NO_ANSWER_SHOWN_MS = 2 * 60_000;

export interface LocateRow {
  /** The status line, or null for none. */
  text: string | null;
  tone: "normal" | "warn";
  /** Locate can be tapped (not while asking, not for someone signed off). */
  canLocate: boolean;
  /** The button's words. */
  button: string;
}

export function locateRow(
  last: LocateStatus | undefined,
  person: { signedOff?: boolean },
  now: number,
  describeAnswer: (a: NonNullable<LocateStatus["answer"]>) => string,
): LocateRow {
  if (person.signedOff) return { text: "Signed off", tone: "normal", canLocate: false, button: "Locate" };
  if (!last) return { text: null, tone: "normal", canLocate: true, button: "Locate" };
  if (last.answer) return { text: describeAnswer(last.answer), tone: "normal", canLocate: true, button: "Locate again" };
  const waited = now - last.request.at;
  if (!last.noAnswer && waited <= LOCATE_WAIT_MS) {
    const secs = Math.max(1, Math.round(waited / 1000));
    return { text: secs >= 20 ? `Still asking… ${secs} s` : "Asking…", tone: "normal", canLocate: false, button: "Asking…" };
  }
  if (waited > NO_ANSWER_SHOWN_MS) return { text: null, tone: "normal", canLocate: true, button: "Locate" };
  return {
    text: "No answer: BlueRoute may not be open on their phone. Try the radio.",
    tone: "warn",
    canLocate: true,
    button: "Locate",
  };
}

/** Said when Locate is tapped while already asking (UX27). */
export const ALREADY_ASKING = "Already asking";
