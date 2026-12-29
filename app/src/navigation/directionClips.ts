// Every direction in the recorded voice (Josh, 5 Dec 2026: "force Emma").
// A prompt is stitched from short recorded phrases chosen by the turn's type
// and distance, never from its words: "In 200 yards" + "turn right" +
// "then" + "turn left". Road names aren't said (they're on the screen); the
// phone's voice says the full prompt, road name and all, only when a phrase
// it needs hasn't been recorded. Pure, so it can be tested.
import type { Maneuver } from "../api/routes";

/** "In 200 yards", recorded to lead on into what follows. As spokenDistance() rounds. */
export const DISTANCE_CLIPS: readonly string[] = [
  "in-50-yards",
  "in-100-yards",
  "in-150-yards",
  "in-200-yards",
  "in-250-yards",
  "in-300-yards",
  "in-350-yards",
  "in-a-quarter-of-a-mile",
  "in-half-a-mile",
  "in-0-7-miles",
  "in-0-8-miles",
  "in-0-9-miles",
  "in-1-mile",
];

/** What to do, said as part of a sentence ("…, turn right" / "…, then turn left"). */
export const ACTION_CLIPS: readonly string[] = [
  "turn-left",
  "turn-right",
  "bear-left",
  "bear-right",
  "turn-sharp-left",
  "turn-sharp-right",
  "make-a-u-turn",
  "keep-left",
  "keep-right",
  "take-the-slip-road-on-the-left",
  "take-the-slip-road-on-the-right",
  "take-the-exit-on-the-left",
  "take-the-exit-on-the-right",
  "continue-straight-on",
  "merge",
  "merge-left",
  "merge-right",
  "at-the-roundabout",
  "take-the-first-exit",
  "take-the-second-exit",
  "take-the-third-exit",
  "take-the-fourth-exit",
  "take-the-fifth-exit",
  "exit-the-roundabout",
  "the-destination-is-ahead",
  "the-destination-is-on-the-left",
  "the-destination-is-on-the-right",
];

/** The "now" calls not already recorded (turn-left-now and the like are in clips.ts). */
export const NOW_CLIPS: readonly string[] = [
  "bear-left-now",
  "bear-right-now",
  "turn-sharp-left-now",
  "turn-sharp-right-now",
  "take-the-slip-road-on-the-left-now",
  "take-the-slip-road-on-the-right-now",
  "take-the-exit-on-the-left-now",
  "take-the-exit-on-the-right-now",
];

/** Joining words and the start of a route. */
export const OTHER_CLIPS: readonly string[] = ["then", "follow-the-route"];

export const DIRECTION_CLIP_KEYS: readonly string[] = [...DISTANCE_CLIPS, ...ACTION_CLIPS, ...NOW_CLIPS, ...OTHER_CLIPS];

/** "In 200 yards" for a distance, rounded exactly as the spoken text is; null past a mile. */
export function distanceClip(metres: number): string | null {
  const miles = metres / 1609.344;
  if (miles >= 0.4) {
    if (miles < 0.65) return "in-half-a-mile";
    const n = Math.round(miles * 10) / 10;
    if (n >= 1) return n === 1 ? "in-1-mile" : null;
    return `in-0-${Math.round(n * 10)}-miles`;
  }
  if (miles >= 0.2) return "in-a-quarter-of-a-mile";
  const yards = Math.max(50, Math.round((metres * 1.0936) / 50) * 50);
  return `in-${yards}-yards`;
}

const ORDINALS = ["first", "second", "third", "fourth", "fifth"];

/** The roundabout's exit, from the routing engine's "…take the 2nd exit…". */
function roundaboutExit(instruction: string): string | null {
  const n = /\b(\d)(?:st|nd|rd|th) exit\b/i.exec(instruction)?.[1];
  const word = n ? ORDINALS[Number(n) - 1] : null;
  return word ? `take-the-${word}-exit` : null;
}

/** What to do at a manoeuvre, as phrases; null where there's nothing recorded for it (a ferry, say). */
export function actionClips(m: Pick<Maneuver, "type" | "instruction">): string[] | null {
  switch (m.type) {
    case 10:
      return ["turn-right"];
    case 15:
      return ["turn-left"];
    case 9:
      return ["bear-right"];
    case 16:
      return ["bear-left"];
    case 11:
      return ["turn-sharp-right"];
    case 14:
      return ["turn-sharp-left"];
    case 12:
    case 13:
      return ["make-a-u-turn"];
    case 23:
      return ["keep-right"];
    case 24:
      return ["keep-left"];
    case 18:
      return ["take-the-slip-road-on-the-right"];
    case 19:
      return ["take-the-slip-road-on-the-left"];
    case 20:
      return ["take-the-exit-on-the-right"];
    case 21:
      return ["take-the-exit-on-the-left"];
    case 8:
    case 17:
    case 22:
      return ["continue-straight-on"];
    case 25:
      return ["merge"];
    case 37:
      return ["merge-right"];
    case 38:
      return ["merge-left"];
    case 26: {
      const exit = roundaboutExit(m.instruction);
      return exit ? ["at-the-roundabout", exit] : null;
    }
    case 27:
      return ["exit-the-roundabout"];
    case 4:
      return ["the-destination-is-ahead"];
    case 5:
      return ["the-destination-is-on-the-right"];
    case 6:
      return ["the-destination-is-on-the-left"];
    default:
      return null;
  }
}

/** The "now" call at the turn itself: one recorded phrase where there is one, else the action alone. */
export function nowClips(m: Pick<Maneuver, "type" | "instruction">): string[] | null {
  const now: Record<number, string> = {
    10: "turn-right-now",
    15: "turn-left-now",
    9: "bear-right-now",
    16: "bear-left-now",
    11: "turn-sharp-right-now",
    14: "turn-sharp-left-now",
    12: "make-a-u-turn-now",
    13: "make-a-u-turn-now",
    23: "keep-right-now",
    24: "keep-left-now",
    18: "take-the-slip-road-on-the-right-now",
    19: "take-the-slip-road-on-the-left-now",
    20: "take-the-exit-on-the-right-now",
    21: "take-the-exit-on-the-left-now",
  };
  const key = now[m.type];
  return key ? [key] : actionClips(m);
}

/** "In 200 yards, turn right" (+ ", then turn left"): null if any part has nothing recorded. */
export function approachClips(
  metres: number,
  m: Pick<Maneuver, "type" | "instruction">,
  then?: Pick<Maneuver, "type" | "instruction"> | null,
): string[] | null {
  const d = distanceClip(metres);
  const act = actionClips(m);
  if (!d || !act) return null;
  if (!then) return [d, ...act];
  const next = actionClips(then);
  return next ? [d, ...act, "then", ...next] : null;
}
