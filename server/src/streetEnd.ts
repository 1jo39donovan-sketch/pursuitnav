// Ends a route on the street of the address picked, not merely the nearest
// road. Valhalla joins a destination to whichever road is closest, and for
// about 1 London address in 30 that's the street or alley behind: 15 Wivenhoe
// Road ended in Chelmer Crescent, 67 m from the front door (checked against
// OpenStreetMap's addresses, 2 Jan 2027).
import type { LngLat } from "./geo.js";
import { normaliseStreet } from "./nominatim.js";
import type { LocatedEdge, Matcher } from "./valhalla.js";

/** How far from the door its own street can be. */
const STREET_WITHIN_M = 75;
/**
 * An unnamed road is often an estate's own way in, so the named street only
 * beats it from about a front garden away; further off, the block is set back.
 */
const STREET_BEATS_UNNAMED_M = 30;

/** Where the route should end: on the address's street if a different road is nearer, else the point given. */
export async function streetEnd(matcher: Matcher, to: LngLat, street: string): Promise<LngLat> {
  const asked = normaliseStreet(street);
  if (!asked) return to;
  let edges: LocatedEdge[];
  try {
    edges = await matcher.locate(to, undefined, { radiusM: STREET_WITHIN_M });
  } catch {
    return to; // never costs the crew the route
  }
  const roads = edges.filter((e) => e.car && e.distanceM !== undefined).sort((a, b) => a.distanceM! - b.distanceM!);
  const on = (e: LocatedEdge) => e.names.some((n) => normaliseStreet(n) === asked);
  const nearest = roads[0];
  const own = roads.find(on);
  if (!nearest || !own?.at || roads.some((e) => on(e) && e.distanceM === nearest.distanceM)) return to;
  const limit = nearest.names.length ? STREET_WITHIN_M : STREET_BEATS_UNNAMED_M;
  return own.distanceM! <= limit ? own.at : to;
}
