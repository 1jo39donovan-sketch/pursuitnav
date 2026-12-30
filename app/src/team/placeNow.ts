import { boroughAt } from "../area/area";
import type { MessagePlace } from "./messages";

/**
 * A place for a position, from what the phone knows by itself: "near <area>",
 * never raw coordinates (UX26). Nothing to wait for: an EMER or a search goes
 * at once, and its address follows (team/sendOnce.ts, sendThenAddress).
 */
export function placeNow(lat: number, lng: number): MessagePlace {
  const area = boroughAt(lat, lng);
  return { lat, lng, label: area ? `near ${area}` : "near here" };
}
