// What to say aloud during turn-by-turn, so the crew can keep their eyes on
// the road. Each turn is called once on the approach and once just before
// it; arrival once. Pure: the screen speaks what this returns.
import type { Maneuver } from "../api/routes";
import { upcomingInstruction, VERB, type Progress } from "./progress";
import { approachClips, nowClips } from "./directionClips";
import { speakable, startPrompt } from "./spokenText";

/**
 * When each call is made: the approach call somewhere between earlyMinM and
 * earlyMaxM out, then the "now" call within nowM. At town speeds these are
 * the fixed distances below; faster, they're seconds ahead, so a crew at 60
 * mph hears the turn as early (in time) as one at 20, and has time to act.
 */
export interface PromptDistances {
  earlyMaxM: number;
  earlyMinM: number;
  nowM: number;
}

const EARLY_MAX_M = 450;
const EARLY_MIN_M = 150;
const NOW_M = 70;
/** Seconds ahead at speed: the warning, its latest point, and the "now" call (said, then acted on). */
const EARLY_MAX_S = 30;
const EARLY_MIN_S = 13;
const NOW_S = 5;
/** Never further out than this: a warning a mile early is forgotten. */
const EARLY_CAP_M = 1300;
const NOW_CAP_M = 250;

/** Call distances for a speed in m/s (null or 0: town distances). */
export function promptDistances(speedMs: number | null | undefined): PromptDistances {
  const v = speedMs && speedMs > 0 ? speedMs : 0;
  return {
    earlyMaxM: Math.min(EARLY_CAP_M, Math.max(EARLY_MAX_M, v * EARLY_MAX_S)),
    earlyMinM: Math.min(EARLY_CAP_M / 2, Math.max(EARLY_MIN_M, v * EARLY_MIN_S)),
    nowM: Math.min(NOW_CAP_M, Math.max(NOW_M, v * NOW_S)),
  };
}

export interface Callout {
  /** Said once per route: remembered so it isn't repeated. */
  key: string;
  /** Other calls this one covers, so they aren't said straight after it. */
  covers?: string[];
  text: string;
  /**
   * The same call from the recorded voice's phrases, without road names
   * ("In 200 yards" + "turn right"): played when every one is recorded,
   * else the phone's voice says `text`. Null: no recorded form.
   */
  clips?: string[] | null;
  /** "urgent" (turn now, arrived) may cut in; the rest wait their turn. */
  priority: "urgent" | "normal";
}

/** "300 yards", "a quarter of a mile", for speaking (UK units, like the screen). */
export function spokenDistance(metres: number): string {
  const miles = metres / 1609.344;
  if (miles >= 0.4) {
    if (miles < 0.65) return "half a mile";
    const n = Math.round(miles * 10) / 10;
    return `${n} mile${n === 1 ? "" : "s"}`;
  }
  if (miles >= 0.2) return "a quarter of a mile";
  const yards = Math.max(50, Math.round((metres * 1.0936) / 50) * 50);
  return `${yards} yards`;
}

/**
 * Two turns closer than this are called together on the approach: "In 300
 * yards, turn left onto Clapham Road, then turn right." The second would
 * otherwise get no warning of its own.
 */
export const CHAIN_WITHIN_M = 150;

/** Valhalla's slip-road manoeuvres (right, left): "Take the slip road on the right". */
const SLIP_ROAD = new Set([18, 19]);

/**
 * The "now" call for a manoeuvre, from the manoeuvre-type table, without the
 * road name (already said on the approach): "Turn left now.", "Keep right
 * now.", "Make a U-turn now.". Null where the full instruction says more
 * (roundabouts, merges, straight on, arrival): those keep it.
 */
export function nowPhrase(m: Pick<Maneuver, "type">): string | null {
  const way = VERB[m.type];
  if (!way || way === "straight on") return null;
  const side = way.split(" ").at(-1)!;
  if (SLIP_ROAD.has(m.type)) return `Take the slip road on the ${side} now.`;
  if (way === "U-turn") return "Make a U-turn now.";
  if (way.startsWith("keep ")) return `Keep ${side} now.`;
  if (way.startsWith("exit ")) return `Take the exit on the ${side} now.`;
  if (way.startsWith("slight ")) return `Bear ${side} now.`;
  if (way.startsWith("sharp ")) return `Turn sharp ${side} now.`;
  return `Turn ${side} now.`;
}

/**
 * The second of two close turns, as it's chained on, naming its road where
 * it has one: "turn right onto Union Road" (named: true). A turn with no road
 * named is just "turn right" (named: false), and its own "now" call then
 * keeps the full instruction. Only turns with a short "now" phrase chain.
 */
function thenPhrase(m: Maneuver): { text: string; named: boolean } | null {
  const now = nowPhrase(m);
  if (!now) return null;
  if (m.streetNames.length) return { text: continuingLower(speakable(upcomingInstruction(m)).replace(/\.$/, "")), named: true };
  return { text: continuingLower(now.replace(/ now\.$/, "")), named: false };
}
const continuingLower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Lower-case the first letter so it reads on after "In 300 yards, ". */
const continuing = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Valhalla's arrival manoeuvre types, by the side the destination is on. */
const ARRIVAL_SIDE: Record<number, "right" | "left" | null> = { 4: null, 5: "right", 6: "left" };

/** Which side of the road the destination is on, from the route's last manoeuvre. */
export function arrivalSide(maneuvers: readonly { type: number }[]): "right" | "left" | null {
  return ARRIVAL_SIDE[maneuvers.at(-1)?.type ?? -1] ?? null;
}

/**
 * The destination as it's said: the address without its postcode or
 * "Point on the map" coordinates, which nobody wants read out.
 */
export function spokenPlace(title: string | undefined): string | null {
  if (!title || /^Point on the map/.test(title)) return null;
  return title.replace(/,?\s*[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i, "").trim() || null;
}

/** The next manoeuvre as said and shown; the arrival names the address ("Destination ahead on the left: 54 Caledonian Road"). */
export function instructionWithPlace(m: Maneuver, title?: string): string {
  const place = spokenPlace(title);
  return m.type in ARRIVAL_SIDE && place ? `${upcomingInstruction(m)}: ${place}` : upcomingInstruction(m);
}

export function nextCallout(
  progress: Progress,
  said: ReadonlySet<string>,
  title?: string,
  /** rerouted: a new route after leaving the old one, said as one line ("New route. Turn right onto Union Road."). */
  opts: { rerouted?: boolean; towards?: string | null; speedMs?: number | null } = {},
): Callout | null {
  const place = spokenPlace(title);
  const { earlyMaxM, earlyMinM, nowM } = promptDistances(opts.speedMs);
  if (progress.arrived) {
    if (said.has("arrived")) return null;
    const side = ARRIVAL_SIDE[progress.current.type] ?? ARRIVAL_SIDE[progress.next?.type ?? -1] ?? null;
    return {
      key: "arrived",
      text: speakable(`You have arrived${place ? ` at ${place}` : ""}${side ? `. It's on the ${side}` : ""}.`),
      clips: ["you-have-arrived", ...(side ? [`its-on-the-${side}`] : [])],
      priority: "urgent",
    };
  }
  const next = progress.next;
  const id = next ? `turn:${next.beginShapeIndex}` : "";
  const d = progress.distanceToNextM;
  // The last call before arriving says which side and the address, door number and all.
  const text = next ? speakable(instructionWithPlace(next, title)) : "";
  if (!said.has("start")) {
    // A new route, or a first turn too close for its own early prompt: the
    // first line is the turn itself. "Head along Clap-" was cut off on 3 Nov
    // by the turn 50 m on, which then interrupted it.
    if (next && (opts.rerouted || d < earlyMinM)) {
      const turn = d <= nowM ? text : `In ${spokenDistance(d)}, ${continuing(text)}`;
      const turnClips = d <= nowM ? nowClips(next) : approachClips(d, next);
      return {
        key: "start",
        covers: d <= nowM ? [`${id}:now`, `${id}:early`] : [`${id}:early`],
        text: `${opts.rerouted ? "New route. " : ""}${turn}`.replace(/\.?$/, "."),
        clips: turnClips ? [...(opts.rerouted ? ["new-route"] : []), ...turnClips] : null,
        priority: d <= nowM ? "urgent" : "normal",
      };
    }
    return {
      key: "start",
      text: startPrompt(progress.current.streetNames, progress.current.instruction, opts.towards),
      clips: [...(opts.rerouted ? ["new-route"] : []), "follow-the-route"],
      priority: "normal",
    };
  }
  if (!next) return null;
  if (d <= nowM) {
    if (said.has(`${id}:now`)) return null;
    // The road was named on the approach: now just the manoeuvre ("Turn left
    // now."). Not when the only mention was a nameless "then turn right".
    const short = said.has(`${id}:early`) && !said.has(`${id}:unnamed`) ? nowPhrase(next) : null;
    return {
      key: `${id}:now`,
      text: short ?? `${text}.`.replace(/\.\.$/, "."),
      clips: nowClips(next),
      priority: "urgent",
    };
  }
  if (d <= earlyMaxM && d >= earlyMinM && !said.has(`${id}:early`)) {
    // A second turn close behind is chained on, so it isn't a surprise.
    const after = progress.after;
    const then = after && next.lengthM <= CHAIN_WITHIN_M ? thenPhrase(after) : null;
    const base = `In ${spokenDistance(d)}, ${continuing(text)}`.replace(/\.$/, "");
    const afterId = after ? `turn:${after.beginShapeIndex}` : "";
    return {
      key: `${id}:early`,
      ...(then ? { covers: then.named ? [`${afterId}:early`] : [`${afterId}:early`, `${afterId}:unnamed`] } : {}),
      text: `${base}${then ? `, then ${then.text}` : ""}.`,
      clips: approachClips(d, next, then ? after : null),
      priority: "normal",
    };
  }
  return null;
}
