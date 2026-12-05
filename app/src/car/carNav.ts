// The navigation screen's state as the car screen needs it. Pure.
import { restrictionPoints, type PoliceRoute, type Route } from "../api/routes";
import { pointAlong, type PreparedRoute, type Progress } from "../navigation/progress";
import { instructionWithPlace } from "../navigation/voice";
import type { CarInput } from "./carScreen";

/** How much of the route ahead the car's map draws. */
export const CAR_LINE_M = 2000;

export function carNavFrom(
  prepared: PreparedRoute,
  progress: Progress,
  active: { route: Route | PoliceRoute; destination: { title?: string } },
): NonNullable<CarInput["nav"]> {
  const title = active.destination.title;
  const here = pointAlong(prepared, progress.along);
  const line: { lat: number; lng: number }[] = here ? [{ lat: here.lat, lng: here.lng }] : [];
  const { shape } = prepared.route;
  for (let i = progress.segment + 1; i < shape.length; i++) {
    if ((prepared.cumulative[i] ?? 0) - progress.along > CAR_LINE_M) break;
    line.push({ lng: shape[i]![0], lat: shape[i]![1] });
  }
  const afterM =
    progress.next && progress.after
      ? (prepared.cumulative[progress.after.beginShapeIndex] ?? 0) - (prepared.cumulative[progress.next.beginShapeIndex] ?? 0)
      : null;
  return {
    next: progress.next,
    after: progress.after,
    distanceToNextM: progress.distanceToNextM,
    afterM,
    remainingM: progress.remainingM,
    remainingS: progress.remainingS,
    arrived: progress.arrived,
    nextText: progress.next ? instructionWithPlace(progress.next, title) : "",
    afterText: progress.after ? instructionWithPlace(progress.after, title) : null,
    maneuvers: prepared.route.maneuvers,
    restrictions:
      "restrictions" in active.route ? restrictionPoints(active.route).map(([lng, lat]) => ({ lat, lng })) : null,
    position: here ? { lat: here.lat, lng: here.lng } : null,
    line,
  };
}
