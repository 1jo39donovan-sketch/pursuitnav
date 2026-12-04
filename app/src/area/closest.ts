// "Closest point of interest": the nearest easy-to-find place to the car, for
// pursuit commentary ("Holloway Road northbound, closest Highbury and
// Islington station"): schools, parks, squares, estates, stations and the like,
// places anyone on the radio could find (4 Dec). Pure, so it can be tested.

/** The kinds of place (as the place list names them) that are easy to find. */
export const LANDMARK_TYPES: ReadonlySet<string> = new Set([
  "School",
  "College",
  "University",
  "Park",
  "Recreation ground",
  "Common",
  "Square",
  "Housing estate",
  "Station",
  "Bus station",
  "Hospital",
  "Hospital with A&E",
  "Police station",
  "Fire station",
  "Ambulance station",
  "Shopping centre",
  "Market",
  "Supermarket",
  "Petrol station",
  "Stadium",
  "Sports centre",
  "Town hall",
  "Library",
  "Place of worship",
]);

/** Further than this, nothing is "closest". */
export const CLOSEST_MAX_M = 1500;

interface Place {
  name: string;
  type: string;
  lat: number;
  lng: number;
}

export interface Closest {
  name: string;
  type: string;
  distanceM: number;
  /** Where it is from the car: "ahead", "behind", "on the left", "on the right"; null without a heading. */
  side: string | null;
}

function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = (b.lat - a.lat) * 111_320;
  const dLng = (b.lng - a.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

function bearing(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = b.lat - a.lat;
  const dLng = (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
  return ((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360;
}

/** Ahead, behind, left or right of a heading. */
export function sideOf(heading: number, to: number): string {
  const d = (((to - heading) % 360) + 540) % 360 - 180;
  if (Math.abs(d) <= 45) return "ahead";
  if (Math.abs(d) >= 135) return "behind";
  return d > 0 ? "on the right" : "on the left";
}

/** The nearest landmark within CLOSEST_MAX_M, or null. */
export function closestLandmark(
  places: readonly Place[],
  here: { lat: number; lng: number },
  heading: number | null,
): Closest | null {
  let best: Place | null = null;
  let bestM = CLOSEST_MAX_M;
  for (const p of places) {
    // A quick box test first: most places are nowhere near.
    if (Math.abs(p.lat - here.lat) > 0.015 || Math.abs(p.lng - here.lng) > 0.025) continue;
    const m = metres(here, p);
    if (m < bestM) {
      best = p;
      bestM = m;
    }
  }
  if (!best) return null;
  return {
    name: best.name,
    type: best.type,
    distanceM: Math.round(bestM),
    side: heading == null || bestM < 30 ? null : sideOf(heading, bearing(here, best)),
  };
}

/** The name as said on the radio: a station says so ("Highbury & Islington station"). */
export function landmarkName(c: Closest): string {
  if (c.type === "Station" && !/station$/i.test(c.name)) return `${c.name} station`;
  return c.name;
}
