// What a car's screen shows (Android Auto now, CarPlay later): the map, the
// next turn, and EMER alerts with an acknowledgement. Search, team set-up
// and Account stay on the phone. Built from the same navigation and team
// state the phone uses, so the car never says anything the phone doesn't.
// Pure and platform-neutral: the Android Auto module (and later CarPlay)
// only draws this; the manoeuvre names below map one-for-one to Google's
// Car App Library Maneuver types and to Apple's CPManeuver symbols.
import type { Maneuver } from "../api/routes";
import { arrivalSide, spokenDistance } from "../navigation/voice";
import { spokenCallsign } from "../navigation/callsign";

/** A manoeuvre as both car platforms describe one. */
export type CarManeuverKind =
  | "depart"
  | "straight"
  | "turn"
  | "slight"
  | "sharp"
  | "u-turn"
  | "keep"
  | "ramp"
  | "exit"
  | "merge"
  | "roundabout"
  | "roundabout-exit"
  | "destination"
  | "unknown";

export interface CarManeuver {
  kind: CarManeuverKind;
  side: "left" | "right" | null;
  /** For a roundabout: which exit (1 = first), if known. */
  exit: number | null;
  /** The Car App Library's name for it (androidManeuverType), for the Android Auto module. */
  android?: string;
}

export interface CarStep {
  maneuver: CarManeuver;
  /** The road it puts you on, as on the phone's turn card; null if none. */
  road: string | null;
  /** The whole instruction, as the phone shows it. */
  instruction: string;
  distanceM: number;
  /** "300 yards", "half a mile": UK units, as said. */
  distanceText: string;
}

export interface CarEmer {
  id: string;
  /** "TEST-1 needs urgent assistance": the callsign as typed, for reading at a glance. */
  title: string;
  /** "Tango Echo Sierra Tango one, needs urgent assistance": for the car's own voice, if used. */
  spoken: string;
  /** Where, as the phone shows it ("near Clapham Road"); null if no label. */
  place: string | null;
  /** Acknowledged from this phone or car: the alert isn't shown again. */
  acknowledged: boolean;
}

export interface CarScreen {
  mode: "idle" | "navigating" | "arrived";
  step: CarStep | null;
  /** The turn after, when it comes soon after (the phone's "Then" line). */
  then: CarStep | null;
  remainingM: number;
  remainingS: number;
  /** Arrival time, ms since 1970. */
  arriveAt: number | null;
  /**
   * The route's badge, word for word as on the phone: "BLUE LIGHT · 3"
   * or "STANDARD". A blue-light route shows its restrictions on the car's
   * map too, as on the phone's.
   */
  badge: string;
  blueLight: boolean;
  restrictions: { lat: number; lng: number }[];
  /** The newest live EMER not yet acknowledged here; null if none. */
  emer: CarEmer | null;
  /** Where the vehicle is, and the route ahead (up to about 2 km), for the car's map. */
  position: { lat: number; lng: number } | null;
  line: { lat: number; lng: number }[];
}

const KINDS: Record<number, Omit<CarManeuver, "exit">> = {
  1: { kind: "depart", side: null },
  2: { kind: "depart", side: "right" },
  3: { kind: "depart", side: "left" },
  4: { kind: "destination", side: null },
  5: { kind: "destination", side: "right" },
  6: { kind: "destination", side: "left" },
  8: { kind: "straight", side: null },
  9: { kind: "slight", side: "right" },
  10: { kind: "turn", side: "right" },
  11: { kind: "sharp", side: "right" },
  12: { kind: "u-turn", side: "right" },
  13: { kind: "u-turn", side: "left" },
  14: { kind: "sharp", side: "left" },
  15: { kind: "turn", side: "left" },
  16: { kind: "slight", side: "left" },
  17: { kind: "straight", side: null },
  18: { kind: "ramp", side: "right" },
  19: { kind: "ramp", side: "left" },
  20: { kind: "exit", side: "right" },
  21: { kind: "exit", side: "left" },
  22: { kind: "straight", side: null },
  23: { kind: "keep", side: "right" },
  24: { kind: "keep", side: "left" },
  25: { kind: "merge", side: null },
  26: { kind: "roundabout", side: null },
  27: { kind: "roundabout-exit", side: null },
  37: { kind: "merge", side: "right" },
  38: { kind: "merge", side: "left" },
};

/** A routing-engine manoeuvre as a car manoeuvre. */
export function carManeuver(m: Pick<Maneuver, "type" | "instruction">): CarManeuver {
  const k = KINDS[m.type] ?? { kind: "unknown" as const, side: null };
  const exit = k.kind === "roundabout" ? Number(/\b(\d)(?:st|nd|rd|th) exit\b/i.exec(m.instruction)?.[1] ?? NaN) : NaN;
  return { ...k, exit: Number.isFinite(exit) ? exit : null };
}

/**
 * The Car App Library's Maneuver type name (androidx.car.app.navigation.model.Maneuver),
 * for the Android Auto module to look up. UK roundabouts go clockwise.
 */
export function androidManeuverType(m: CarManeuver): string {
  const s = m.side === "left" ? "LEFT" : "RIGHT";
  switch (m.kind) {
    case "depart":
      return "TYPE_DEPART";
    case "straight":
      return "TYPE_STRAIGHT";
    case "turn":
      return `TYPE_TURN_NORMAL_${s}`;
    case "slight":
      return `TYPE_TURN_SLIGHT_${s}`;
    case "sharp":
      return `TYPE_TURN_SHARP_${s}`;
    case "u-turn":
      return `TYPE_U_TURN_${s}`;
    case "keep":
      return `TYPE_KEEP_${s}`;
    case "ramp":
      return `TYPE_ON_RAMP_NORMAL_${s}`;
    case "exit":
      return `TYPE_OFF_RAMP_NORMAL_${s}`;
    case "merge":
      return m.side ? `TYPE_MERGE_${s}` : "TYPE_MERGE_SIDE_UNSPECIFIED";
    case "roundabout":
      return m.exit ? "TYPE_ROUNDABOUT_ENTER_AND_EXIT_CW" : "TYPE_ROUNDABOUT_ENTER_CW";
    case "roundabout-exit":
      return "TYPE_ROUNDABOUT_EXIT_CW";
    case "destination":
      return m.side ? `TYPE_DESTINATION_${s}` : "TYPE_DESTINATION";
    default:
      return "TYPE_UNKNOWN";
  }
}

function step(m: Maneuver, distanceM: number, instruction: string): CarStep {
  const maneuver = carManeuver(m);
  return {
    maneuver: { ...maneuver, android: androidManeuverType(maneuver) },
    road: m.streetNames[0]?.split("/")[0]?.trim() || null,
    instruction,
    distanceM,
    distanceText: spokenDistance(distanceM),
  };
}

export interface CarInput {
  /** Navigation now, or null when not navigating. */
  nav: {
    next: Maneuver | null;
    after: Maneuver | null;
    distanceToNextM: number;
    /** Metres from the next turn to the one after. */
    afterM: number | null;
    remainingM: number;
    remainingS: number;
    arrived: boolean;
    /** The instruction text the phone shows for next and after. */
    nextText: string;
    afterText: string | null;
    maneuvers: readonly { type: number }[];
    restrictions: { lat: number; lng: number }[] | null;
    position: { lat: number; lng: number } | null;
    line: { lat: number; lng: number }[];
  } | null;
  emers: readonly { emer: { id: string; place?: { label?: string } | null }; who: string }[];
  acknowledged: ReadonlySet<string>;
  now: number;
}

/** What the car's screen shows now. */
export function carScreen(i: CarInput): CarScreen {
  const live = i.emers.find((e) => !i.acknowledged.has(e.emer.id)) ?? null;
  const emer: CarEmer | null = live
    ? {
        id: live.emer.id,
        title: `${live.who} needs urgent assistance`,
        spoken: `${spokenCallsign(live.who)}, needs urgent assistance.`,
        place: live.emer.place?.label ?? null,
        acknowledged: false,
      }
    : null;
  const n = i.nav;
  const blueLight = !!n?.restrictions;
  const base = {
    badge: blueLight ? `BLUE LIGHT · ${n!.restrictions!.length}` : "STANDARD",
    blueLight,
    restrictions: n?.restrictions ?? [],
    emer,
    position: n?.position ?? null,
    line: n?.line ?? [],
  };
  if (!n) return { mode: "idle", step: null, then: null, remainingM: 0, remainingS: 0, arriveAt: null, ...base };
  if (n.arrived) {
    const side = arrivalSide(n.maneuvers);
    return {
      mode: "arrived",
      step: {
        maneuver: { kind: "destination", side, exit: null },
        road: null,
        instruction: side ? `Arrived: on the ${side}` : "Arrived",
        distanceM: 0,
        distanceText: "",
      },
      then: null,
      remainingM: 0,
      remainingS: 0,
      arriveAt: i.now,
      ...base,
    };
  }
  return {
    mode: "navigating",
    step: n.next ? step(n.next, n.distanceToNextM, n.nextText) : null,
    then: n.after && n.afterText ? step(n.after, n.distanceToNextM + (n.afterM ?? 0), n.afterText) : null,
    remainingM: n.remainingM,
    remainingS: n.remainingS,
    arriveAt: i.now + n.remainingS * 1000,
    ...base,
  };
}
