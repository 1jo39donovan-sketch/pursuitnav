// Door numbers a permanent team adds where the map has none: which buildings are
// missing one, and what's shown. Plain logic, so it can be tested off the phone.
import { distanceM } from "../geo";

type LngLat = [number, number];

/** A number someone in this phone's permanent team has added, shown to the team. */
export interface AddedDoor {
  id: string;
  lat: number;
  lng: number;
  number: string;
  road: string;
}
/**
 * The building tapped, and whether the map numbers it. The map often draws a
 * whole terrace as one shape, so in anything longer than a house a number
 * goes where the officer tapped, not in the middle, and each door is its own.
 */
export interface TappedBuilding {
  outline: LngLat[];
  /** One house, by its size: any number on it is its number. */
  house: boolean;
  /** Where a number added here goes. */
  at: LngLat;
  numbered: boolean;
}

/** Longer than this (m) and a shape may be several houses. */
const HOUSE_M = 15;
/** In a terrace, a number this close to the tap is the tapped door's. */
const DOOR_M = 4;

/** A number this close to a building's wall is that building's: entrances are often mapped on the wall itself. */
const WALL_M = 1;

/** "14 a" → "14A"; null if it isn't a door number. */
export function doorNumber(typed: string): string | null {
  const n = typed.toUpperCase().replace(/\s+/g, "").replace(/[–—]/g, "-");
  return /^[1-9]\d{0,3}[A-Z]?(-[1-9]\d{0,3}[A-Z]?)?$/.test(n) ? n : null;
}

/** Why Save is greyed out, or null: it can be pressed, or nothing has been typed yet. */
export function whyNoSave(s: {
  typed: string;
  /** Still asking the map for the streets. */
  looking: boolean;
  /** What the map said instead of the streets: it stays while a number is typed. */
  problem: string | null;
  street: string | null;
}): string | null {
  if (s.problem) return s.problem;
  if (!s.typed.trim()) return null;
  if (!doorNumber(s.typed)) return "Type it like 14, 14A or 12-16.";
  if (s.looking) return "Finding the street…";
  return s.street ? null : "Pick the street.";
}

const metres = (a: LngLat, b: LngLat) => distanceM({ lat: a[1], lng: a[0] }, { lat: b[1], lng: b[0] });

export function inside(ring: LngLat[], [lng, lat]: LngLat): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[i]!;
    const [x2, y2] = ring[j]!;
    if (y1 > lat !== y2 > lat && lng < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) hit = !hit;
  }
  return hit;
}

function metresToWall(ring: LngLat[], p: LngLat): number {
  // Flat metres around the point: fine over a building.
  const kx = 111_320 * Math.cos((p[1] * Math.PI) / 180);
  const ky = 111_320;
  let best = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const ax = (ring[i - 1]![0] - p[0]) * kx;
    const ay = (ring[i - 1]![1] - p[1]) * ky;
    const dx = (ring[i]![0] - p[0]) * kx - ax;
    const dy = (ring[i]![1] - p[1]) * ky - ay;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** The middle of a building; the tap itself for a shape whose middle is outside it (an L or a horseshoe). */
function middle(ring: LngLat[], tap: LngLat): LngLat {
  const [ox, oy] = ring[0]!;
  let area = 0;
  let x = 0;
  let y = 0;
  for (let i = 1; i < ring.length; i++) {
    const ax = ring[i - 1]![0] - ox;
    const ay = ring[i - 1]![1] - oy;
    const bx = ring[i]![0] - ox;
    const by = ring[i]![1] - oy;
    const cross = ax * by - bx * ay;
    area += cross;
    x += (ax + bx) * cross;
    y += (ay + by) * cross;
  }
  if (!area) return tap;
  const c: LngLat = [ox + x / (3 * area), oy + y / (3 * area)];
  return inside(ring, c) ? c : tap;
}

/** Where a number is drawn. The map's data joins every door with the same number into one feature. */
export function pointsOf(g: GeoJSON.Geometry | null | undefined): LngLat[] {
  return (g?.type === "Point" ? [g.coordinates] : g?.type === "MultiPoint" ? g.coordinates : []) as LngLat[];
}

type Feature = { geometry?: GeoJSON.Geometry | null };

/** The building under a tap, from the map's buildings there and the numbers around it; null off any building. */
export function tappedBuilding(
  buildings: Feature[],
  numbers: Feature[],
  tap: LngLat,
  /** The tap was on a number drawn on the map. */
  onNumber = false,
): TappedBuilding | null {
  const rings = buildings.flatMap(({ geometry: g }) =>
    g?.type === "Polygon" ? [g.coordinates[0]!] : g?.type === "MultiPolygon" ? g.coordinates.map((p) => p[0]!) : [],
  ) as LngLat[][];
  const outline = rings.find((r) => inside(r, tap));
  if (!outline) return null;
  const own = numbers.flatMap(({ geometry: g }) => {
    return pointsOf(g).filter((at) => inside(outline, at) || metresToWall(outline, at) <= WALL_M);
  });
  const lngs = outline.map((p) => p[0]);
  const lats = outline.map((p) => p[1]);
  const [w, e] = [Math.min(...lngs), Math.max(...lngs)];
  const [s, n] = [Math.min(...lats), Math.max(...lats)];
  const house = Math.max(metres([w, s], [e, s]), metres([w, s], [w, n])) <= HOUSE_M;
  // A long shape with one number is a block with that number; with several, a terrace, door by door.
  const numbered = onNumber || (house || own.length === 1 ? own.length > 0 : own.some((at) => metres(at, tap) <= DOOR_M));
  return { outline, house, at: house ? middle(outline, tap) : tap, numbered };
}

/** The door added on this building (in a terrace, where it was tapped), if any. */
export function doorOn<D extends { lat: number; lng: number }>(building: TappedBuilding, doors: D[]): D | undefined {
  const on = doors.filter((d) => inside(building.outline, [d.lng, d.lat]));
  if (building.house) return on[0];
  const away = (d: D) => metres([d.lng, d.lat], building.at);
  return on.filter((d) => away(d) <= DOOR_M).sort((a, b) => away(a) - away(b))[0];
}

/** What the map draws. */
export function doorFeatures(added: AddedDoor[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: added.map((d) => ({
      type: "Feature",
      properties: { label: d.number },
      geometry: { type: "Point", coordinates: [d.lng, d.lat] },
    })),
  };
}

/** The list kept on the phone; anything malformed is left out. */
export function parseDoors(list: unknown): AddedDoor[] {
  const ok = (d: Partial<AddedDoor> | null) =>
    !!d &&
    typeof d.id === "string" &&
    typeof d.number === "string" &&
    typeof d.road === "string" &&
    Number.isFinite(d.lat) &&
    Number.isFinite(d.lng);
  return Array.isArray(list) ? (list.filter(ok) as AddedDoor[]) : [];
}
