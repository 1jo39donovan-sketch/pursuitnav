// The map's route, destination and restriction layers, rebuilt only when what
// they show changes. Screens pass new arrays on every GPS fix (about once a
// second) even when nothing changed, and the map then re-sent every layer to
// MapLibre each time: the main cause of lag on phones (4 Dec).
import { useMemo } from "react";

import {
  destinationGeoJSON,
  pointsGeoJSON,
  routesGeoJSON,
  type MapRoute,
} from "./mapShared";

type LngLat = [number, number] | readonly number[];

const pt = (p: LngLat | null | undefined) => (p ? `${p[0]},${p[1]}` : "");

/** Changes when a route's id, colour, dash or line changes (a new line is a new array). */
export function routesKey(routes: readonly MapRoute[]): string {
  return routes
    .map((r) => `${r.id}:${r.color}:${r.dashed ? 1 : 0}:${r.shape.length}:${pt(r.shape[0])}:${pt(r.shape[r.shape.length - 1])}`)
    .join("|");
}

/** Changes when any point changes. */
export function pointsKey(points: readonly LngLat[] | undefined): string {
  return (points ?? []).map(pt).join(";");
}

export function useMapData(
  routes: MapRoute[],
  destination: LngLat | null | undefined,
  destinationNumber: string | null | undefined,
  restrictions: LngLat[] | undefined,
) {
  const rKey = routesKey(routes);
  const dKey = `${pt(destination)}#${destinationNumber ?? ""}`;
  const xKey = pointsKey(restrictions);
  // Keyed on what's shown, not on the arrays' identity.
  /* eslint-disable react-hooks/exhaustive-deps */
  const routesData = useMemo(() => routesGeoJSON(routes), [rKey]);
  const destinationData = useMemo(
    () => destinationGeoJSON(destination as [number, number] | null | undefined, destinationNumber),
    [dKey],
  );
  const restrictionsData = useMemo(() => pointsGeoJSON(restrictions as [number, number][] | undefined), [xKey]);
  /* eslint-enable react-hooks/exhaustive-deps */
  return { routesData, destinationData, restrictionsData };
}
