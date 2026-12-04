// A map source or layer, or nothing when the map isn't ready, has failed or
// is closing: maplibre's style is gone then, and asking it throws "Cannot read
// properties of null (reading 'getSource')" (stress test, 4 Dec). Never a crash.

interface MapLike {
  getSource(id: string): unknown;
  getLayer(id: string): unknown;
}
interface GeoJSONLike {
  setData(data: GeoJSON.GeoJSON): unknown;
}

export function sourceOf<S extends GeoJSONLike = GeoJSONLike>(m: MapLike | null | undefined, id: string): S | undefined {
  if (!m) return undefined;
  try {
    return (m.getSource(id) as S | undefined) ?? undefined;
  } catch {
    return undefined;
  }
}

export function hasLayer(m: MapLike | null | undefined, id: string): boolean {
  try {
    return !!m?.getLayer(id);
  } catch {
    return false;
  }
}
