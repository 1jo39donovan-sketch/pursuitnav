// Pieces shared by the phone (LiveMap.tsx) and browser (LiveMap.web.tsx) maps.
import { pointsOf, type TappedBuilding } from "../doors/doors";
import type {
  CircleLayerSpecification,
  FillLayerSpecification,
  FilterSpecification,
  LineLayerSpecification,
  LngLat,
  LngLatBounds,
  SymbolLayerSpecification,
} from "@maplibre/maplibre-react-native";

import { region } from "../config";
import type { MapView } from "../session/SessionProvider";

export interface MapRoute {
  id: string;
  shape: LngLat[];
  color: string;
  dashed?: boolean;
}

/** Properties carried by each place marker feature. */
export interface MarkerProperties {
  name: string;
  type: string;
  address: string;
  borough: string;
  color: string;
  /** More to say, a line each (who runs it, custody…): police, fire, A&E badges. */
  notes?: string;
}

export interface LiveMapProps {
  /** Rotate the map so the direction of travel points up (pursuit mini map). */
  headingUp?: boolean;
  /** North up, direction of travel up, or tilted 3D; overrides headingUp. */
  view?: MapView;
  /** Show the button that cycles the view (navigation and pursuit maps). */
  viewControl?: boolean;
  /** Where a blue-light route relies on a restriction: shown as a red "R". */
  restrictions?: LngLat[];
  /** Zoom in when slow (junctions, dense streets) and out when fast. */
  autoZoom?: boolean;
  /** + and − buttons. */
  zoomControl?: boolean;
  /** Bigger, brighter road names than the map style's own. */
  roadNames?: boolean;
  /** House numbers close in (off while navigating, where they crowded the road). */
  houseNumbers?: boolean;
  /**
   * With houseNumbers off: our own door numbers (road-names source) shown
   * close in, without remaking the map. Navigation turns them on when the
   * car has stopped, to find the door (PM review, P2).
   */
  doorNumbers?: boolean;
  /** The destination's door number, drawn on its pin ("54"). */
  destinationNumber?: string | null;
  /** Show the vehicle as an arrow pointing the way it's going (navigation, pursuit). */
  vehicleArrow?: boolean;
  /** Named blocks and estates to label (points with a "name"), when zoomed in. */
  labels?: GeoJSON.FeatureCollection | null;
  /** Colleagues in a team session (points with a "name": their callsign), at every zoom. */
  team?: GeoJSON.FeatureCollection | null;
  /** Zoom used while following the officer's position. */
  followZoom?: number;
  /** Hide map controls for small embedded maps. */
  compact?: boolean;
  /**
   * Height of whatever floats over the top of the map (a search box): the
   * map's buttons start below it, and routes are framed clear of it.
   */
  overlayTop?: number;
  /** The same for a sheet over the bottom of the map: Recentre and the credit sit above it. */
  overlayBottom?: number;
  routes?: MapRoute[];
  /** A "Where am I" button with the map's buttons (Search). */
  onWhereAmI?: () => void;
  /** Navigating: with the map turned to the way of travel, the vehicle sits low on the screen to show the road ahead. */
  lookAhead?: boolean;
  destination?: LngLat | null;
  onLongPress?: (point: LngLat) => void;
  /** A tap on the map itself, not on a place marker (what's here), with the house number drawn nearest it, if any. */
  onPress?: (point: LngLat, houseNumber: string | null, building?: TappedBuilding | null, zoomIn?: () => void) => void;
  /**
   * Tell onPress which building was tapped and whether the map numbers it (for
   * adding door numbers), or from too far out to tell, how to zoom in there.
   */
  buildingTaps?: boolean;
  /** Zoomed in far enough to tap a building in the area the app covers, or no longer. */
  onCloseIn?: (close: boolean) => void;
  /** When this changes to a set of points, stop following and show them all. */
  fitTo?: LngLat[] | null;
  /** Place markers (points with MarkerProperties). */
  markers?: GeoJSON.FeatureCollection | null;
  onMarkerPress?: (marker: MarkerProperties, point: LngLat) => void;
  /**
   * Where to draw the vehicle instead of the raw GPS fix: its point on the route
   * while navigating, so the arrow sits on the road. Null: the GPS fix.
   */
  snapTo?: { lng: number; lat: number; course: number } | null;
  /** A tap on a colleague's dot: their member ID. */
  onTeamPress?: (memberId: string) => void;
}

const ANYWHERE: LngLatBounds = [-180, -85, 180, 85];

/** Whether this is outside the area the app covers. */
export function outsideArea(at: { lng: number; lat: number } | null | undefined): boolean {
  const [w, s, e, n] = region.maxBounds;
  return !!at && (at.lng < w || at.lng > e || at.lat < s || at.lat > n);
}

/**
 * The box the map can be moved in. Anywhere for a phone outside the area: the
 * map opens on the phone, and an iPhone map centred outside its box refuses
 * every drag (found in Dublin, 1 Jan 2027).
 */
export const mapBounds = (outside: boolean): LngLatBounds => (outside ? ANYWHERE : region.maxBounds);

/** The destination as GeoJSON, its door number (if any) with it for the pin's label. */
export function destinationGeoJSON(point: LngLat | null | undefined, number?: string | null): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: point
      ? [{ type: "Feature", geometry: { type: "Point", coordinates: point }, properties: number ? { number } : {} }]
      : [],
  };
}

/** The door number at the start of an address: "54" from "Flat 3, 54 Caledonian Road" or "54A Caledonian Road". */
export function doorNumberOf(title: string | null | undefined): string | null {
  const m = /^(?:(?:flat|apartment|unit)\s+\w+,?\s+)?(\d{1,4}[A-Za-z]?)(?:-\d{1,4}[A-Za-z]?)?,?\s+\D/i.exec((title ?? "").trim());
  return m?.[1] ?? null;
}

/** Glyph font for marker labels; OpenFreeMap's styles serve Noto Sans. */
export const LABEL_FONT = ["Noto Sans Regular"];

export const EMPTY_COLLECTION: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

// Shared layer settings for place markers, so phone and browser look alike.
/** Place dots from street level: further out, a borough's thousands of them hide the map. */
export const MARKER_MIN_ZOOM = 14;
export const MARKER_CIRCLE_PAINT: CircleLayerSpecification["paint"] = {
  "circle-color": ["get", "color"],
  "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 2.5, 15, 5, 18, 8],
  "circle-stroke-color": "#0c1220",
  "circle-stroke-width": 1.5,
  "circle-opacity": 0.95,
};

/** The door number above the destination pin. */
export const DESTINATION_NUMBER_LAYOUT: SymbolLayerSpecification["layout"] = {
  "text-field": ["get", "number"],
  "text-font": ["Noto Sans Bold"],
  "text-size": 16,
  "text-anchor": "bottom",
  "text-offset": [0, -0.9],
  "text-allow-overlap": true,
  "text-ignore-placement": true,
};
export const DESTINATION_NUMBER_PAINT: SymbolLayerSpecification["paint"] = {
  "text-color": "#0c1220",
  "text-halo-color": "#ffb627",
  "text-halo-width": 3,
};

export const MARKER_LABEL_LAYOUT: SymbolLayerSpecification["layout"] = {
  "text-field": ["get", "name"],
  "text-font": LABEL_FONT,
  "text-size": 12,
  "text-offset": [0, 1.1],
  "text-anchor": "top",
  "text-max-width": 9,
  "text-optional": true,
};

export const MARKER_LABEL_PAINT: SymbolLayerSpecification["paint"] = {
  "text-color": "#e7ecf5",
  "text-halo-color": "#0c1220",
  "text-halo-width": 1.5,
};

/** Navigating with the map turned: the vehicle this far down from the middle, as a share of the map's height. */
export const LOOK_AHEAD = 0.45;

/** Routes: a solid line with a white edge, clear on the day and night maps. */
export const ROUTE_LINE_PAINT: LineLayerSpecification["paint"] = { "line-color": ["get", "color"], "line-width": 6 };
export const ROUTE_CASING_PAINT: LineLayerSpecification["paint"] = {
  "line-color": "#ffffff",
  "line-width": 10,
  "line-opacity": 0.9,
};
/** The route not picked out, under the other, on Search. */
export const ROUTE_ALT = "#8a97b0";

export function routesGeoJSON(routes: MapRoute[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: routes.map((r) => ({
      type: "Feature",
      geometry: { type: "LineString", coordinates: r.shape },
      properties: { id: r.id, color: r.color, dashed: !!r.dashed },
    })),
  };
}

export function pointGeoJSON(point: LngLat | null | undefined): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: point ? [{ type: "Feature", geometry: { type: "Point", coordinates: point }, properties: {} }] : [],
  };
}

/** [west, south, east, north] around the points. */
export function boundsOf(points: LngLat[]): [number, number, number, number] {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lng, lat] of points) {
    w = Math.min(w, lng);
    e = Math.max(e, lng);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  // Never frame less than ~300 m, or a single point zooms all the way in.
  const MIN_SPAN = 0.003;
  const padLng = Math.max(0, MIN_SPAN - (e - w)) / 2;
  const padLat = Math.max(0, MIN_SPAN - (n - s)) / 2;
  return [w - padLng, s - padLat, e + padLng, n + padLat];
}

export const FIT_PADDING = { top: 60, right: 40, bottom: 60, left: 40 };
export const FIT_DELAY_MS = 150;

/** Camera tilt and rotation for each view. */
export function cameraFor(view: MapView, course: number | null): { bearing: number; pitch: number } {
  if (view === "north" || course == null) return { bearing: 0, pitch: view === "3d" ? 55 : 0 };
  return { bearing: course, pitch: view === "3d" ? 55 : 0 };
}

/**
 * One frame's step of the map's turn towards `to`, the short way round: at a
 * junction the map swings round over a second or so rather than snapping with
 * the vehicle's course (30 Oct drive, 1:27).
 */
export function easeBearing(from: number, to: number, f = 0.04): number {
  const diff = ((to - from + 540) % 360) - 180;
  return Math.abs(diff) < 0.5 ? to : (from + diff * f + 360) % 360;
}

export const RESTRICTION_RED = "#e5484d";

export const RESTRICTION_CIRCLE_PAINT: CircleLayerSpecification["paint"] = {
  "circle-radius": 11,
  "circle-color": RESTRICTION_RED,
  "circle-stroke-color": "#ffffff",
  "circle-stroke-width": 2,
};

export const RESTRICTION_LABEL_LAYOUT: SymbolLayerSpecification["layout"] = {
  "text-field": "R",
  "text-font": ["Noto Sans Bold"],
  "text-size": 13,
  "text-allow-overlap": true,
  "text-ignore-placement": true,
};

export const RESTRICTION_LABEL_PAINT: SymbolLayerSpecification["paint"] = { "text-color": "#ffffff" };

export function pointsGeoJSON(points: LngLat[] | undefined): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: (points ?? []).map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: p }, properties: {} })),
  };
}

/**
 * Extra zoom for the speed: closer in when crawling through junctions and
 * dense streets, further out at speed to see what's coming.
 */
export function speedZoom(speedMs: number | null): number {
  if (speedMs == null) return 0;
  // A smooth slope rather than steps: in stop-start traffic the speed hovers
  // round a step, and the map zoomed in and out every few seconds.
  const mph = speedMs * 2.23694;
  return Math.max(-1, Math.min(1, 1 - ((mph - 10) / 35) * 2));
}

/**
 * Road names drawn on top of the map style's own, bigger and brighter, so
 * the crew can always read the roads around them. Uses the street names in
 * OpenFreeMap's tiles ("openmaptiles" source).
 */
export const ROAD_NAME_SOURCE = "openmaptiles";
export const ROAD_NAME_SOURCE_LAYER = "transportation_name";
export const roadNameLayout: SymbolLayerSpecification["layout"] = {
  "symbol-placement": "line",
  "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
  "text-font": ["Noto Sans Bold"],
  "text-size": ["interpolate", ["linear"], ["zoom"], 14, 12, 17, 16, 19, 19],
  "text-max-angle": 30,
  "symbol-spacing": 250,
};
export function roadNamePaint(theme: "night" | "day"): SymbolLayerSpecification["paint"] {
  return theme === "night"
    ? { "text-color": "#ffffff", "text-halo-color": "#0c1220", "text-halo-width": 2 }
    : { "text-color": "#111111", "text-halo-color": "#ffffff", "text-halo-width": 2 };
}

/**
 * House numbers on the buildings, close in (from the same tiles'
 * "housenumber" layer), so a crew looking at the map can see which door is
 * which. Clear on either map; they give way to road names.
 */
export const HOUSE_NUMBER_SOURCE_LAYER = "housenumber";
export const HOUSE_NUMBER_MIN_ZOOM = 16.5;
/** Our house-number layer, and how far from a tap (px) a number on it counts as the one tapped. */
export const HOUSE_NUMBER_LAYER = "house-numbers";
export const HOUSE_NUMBER_TAP_PX = 30;

/** The house number drawn nearest a tap, from the map's features there. */
export function nearestHouseNumber(
  features: { properties?: Record<string, unknown> | null; geometry?: GeoJSON.Geometry | null }[],
  at: LngLat,
): string | null {
  let best: string | null = null;
  let bestD = Infinity;
  for (const f of features) {
    const n = f.properties?.housenumber;
    if (typeof n !== "string" && typeof n !== "number") continue;
    for (const [lng, lat] of pointsOf(f.geometry)) {
      const d = (lng - at[0]) ** 2 + (lat - at[1]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = String(n);
      }
    }
  }
  return best;
}
export const houseNumberLayout: SymbolLayerSpecification["layout"] = {
  "text-field": ["get", "housenumber"],
  "text-font": ["Noto Sans Bold"],
  "text-size": ["interpolate", ["linear"], ["zoom"], 16.5, 11, 19, 15],
  "text-padding": 2,
};
export function houseNumberPaint(theme: "night" | "day"): SymbolLayerSpecification["paint"] {
  return theme === "night"
    ? { "text-color": "#ffd27a", "text-halo-color": "#0c1220", "text-halo-width": 1.5 }
    : { "text-color": "#5a3b00", "text-halo-color": "#ffffff", "text-halo-width": 1.5 };
}

/** Door numbers the team added: green, so they're never taken for the map's own, which they give way to. */
export const ADDED_DOOR_LAYER = "added-doors";
export const addedDoorLayout: SymbolLayerSpecification["layout"] = { ...houseNumberLayout, "text-field": ["get", "label"] };
export function addedDoorPaint(theme: "night" | "day"): SymbolLayerSpecification["paint"] {
  return theme === "night"
    ? { "text-color": "#6fe3a5", "text-halo-color": "#0c1220", "text-halo-width": 1.5 }
    : { "text-color": "#0b6b3a", "text-halo-color": "#ffffff", "text-halo-width": 1.5 };
}
/**
 * Unseen copies of the buildings and of every house number, to look up what
 * was tapped: the number labels hide each other where they'd overlap, and
 * some map styles draw no buildings.
 */
export const BUILDING_TAP_LAYER = "building-taps";
export const NUMBER_TAP_LAYER = "number-taps";
export const BUILDING_SOURCE_LAYER = "building";
export const BUILDING_TAP_PAINT: FillLayerSpecification["paint"] = { "fill-color": "#000000", "fill-opacity": 0.01 };
export const NUMBER_TAP_PAINT: CircleLayerSpecification["paint"] = { "circle-radius": 1, "circle-opacity": 0.01 };
/** Where "Zoom in" goes: a building fills a thumb. */
export const BUILDING_ZOOM = 18;
/** How far from the tap (px) numbers are looked for: past the ends of a long block, close in. */
export const BUILDING_TAP_PX = 500;

/** Block and estate names: blue, like their place colour, readable on either map. */
export const LABEL_LAYOUT: SymbolLayerSpecification["layout"] = {
  "text-field": ["get", "name"],
  "text-font": ["Noto Sans Bold"],
  "text-size": 13,
  "text-max-width": 8,
  "text-allow-overlap": false,
};
/** Block names from here; estates from ESTATE_LABEL_MIN_ZOOM. */
export const BLOCK_LABEL_MIN_ZOOM = 15;
/** Estates are labelled from zoom 14, when a crew is still picking out the area (PM, 6 Dec). */
export const ESTATE_LABEL_MIN_ZOOM = 14;
export const BLOCK_LABEL_FILTER: FilterSpecification = ["!", ["to-boolean", ["get", "estate"]]];
export const ESTATE_LABEL_FILTER: FilterSpecification = ["to-boolean", ["get", "estate"]];
/**
 * Estate names: a little larger, and in a layer above the block names and
 * the base map's labels. MapLibre places the top layer's labels first, so a
 * block or street label that would collide gives way to the estate, never
 * the other way round. Estates still don't overlap each other, so two side
 * by side at zoom 14 stay readable (one waits for the next zoom).
 */
export const ESTATE_LABEL_LAYOUT: SymbolLayerSpecification["layout"] = {
  ...LABEL_LAYOUT,
  "text-size": 15,
  "text-max-width": 9,
  "text-allow-overlap": false,
};
export function labelPaint(theme: "night" | "day"): SymbolLayerSpecification["paint"] {
  return theme === "night"
    ? { "text-color": "#93c5fd", "text-halo-color": "#0c1220", "text-halo-width": 2 }
    : { "text-color": "#1d4ed8", "text-halo-color": "#ffffff", "text-halo-width": 2 };
}

// Colleagues: a green dot with their callsign beside it, never hidden by other labels.
export const TEAM_COLOR = "#22c55e";
export const TEAM_CIRCLE_PAINT: CircleLayerSpecification["paint"] = {
  // A team caution (a message with a place) is amber; colleagues are green.
  "circle-color": ["case", ["boolean", ["get", "caution"], false], "#ffb627", TEAM_COLOR],
  "circle-radius": 9,
  "circle-stroke-color": "#ffffff",
  "circle-stroke-width": 2,
  // A rough position (a phone without a good fix) is drawn faint.
  "circle-opacity": ["case", ["boolean", ["get", "rough"], false], 0.45, 1],
  "circle-stroke-opacity": ["case", ["boolean", ["get", "rough"], false], 0.45, 1],
};
export const TEAM_LABEL_LAYOUT: SymbolLayerSpecification["layout"] = {
  "text-field": ["get", "name"],
  "text-font": ["Noto Sans Bold"],
  "text-size": 14,
  "text-offset": [0, -1.4],
  "text-allow-overlap": true,
  "text-ignore-placement": true,
};
export function teamLabelPaint(theme: "night" | "day"): SymbolLayerSpecification["paint"] {
  // An EMER's label is red.
  const emer = ["boolean", ["get", "emer"], false] as ["boolean", ["get", string], boolean];
  return theme === "night"
    ? { "text-color": ["case", emer, "#ff8a8d", "#86efac"], "text-halo-color": "#0c1220", "text-halo-width": 2 }
    : { "text-color": ["case", emer, "#c62828", "#15803d"], "text-halo-color": "#ffffff", "text-halo-width": 2 };
}

// The team source also carries lines (an area search's circle and the roads
// driven in it) and EMERs: each layer takes only its own.
const isPoint = ["==", ["geometry-type"], "Point"];
const isEmer = ["boolean", ["get", "emer"], false];
/** Colleagues and cautions (not EMERs). */
export const TEAM_DOT_FILTER = ["all", isPoint, ["!", isEmer]] as unknown as FilterSpecification;
/** Every point's label, EMERs included. */
export const TEAM_LABEL_FILTER = isPoint as unknown as FilterSpecification;
export const EMER_FILTER = ["all", isPoint, isEmer] as unknown as FilterSpecification;
/** An EMER: big, flashing red and white (the map flips `flash` about every 0.7 s). */
export function emerPaint(flash: boolean): CircleLayerSpecification["paint"] {
  return {
    "circle-color": flash ? "#ff2d2d" : "#ffffff",
    "circle-radius": 13,
    "circle-stroke-color": flash ? "#ffffff" : "#ff2d2d",
    "circle-stroke-width": 5,
  };
}
export const FLASH_MS = 700;
/** An area search's edge: a dashed blue circle. */
export const SEARCH_EDGE_FILTER = ["==", ["get", "line"], "search"] as unknown as FilterSpecification;
export const SEARCH_EDGE_PAINT: LineLayerSpecification["paint"] = {
  "line-color": "#3d8bff",
  "line-width": 2.5,
  "line-dasharray": [2, 2],
};
/** Roads driven in a search: green in the last 10 min, amber 10–30, brown after. */
export const SEARCH_COVERED_FILTER = ["in", ["get", "line"], ["literal", ["fresh", "recent", "old"]]] as unknown as FilterSpecification;
export const SEARCH_COVERED_PAINT: LineLayerSpecification["paint"] = {
  "line-color": ["match", ["get", "line"], "fresh", "#3ccf8e", "recent", "#ffb627", "#b9822a"],
  "line-width": 7,
  "line-opacity": 0.85,
};
export const SEARCH_COVERED_LAYOUT: LineLayerSpecification["layout"] = { "line-cap": "round", "line-join": "round" };

/** Points with a name, for the labels prop. */
export function namedPoints<T extends { name: string; lat: number; lng: number }>(
  items: T[],
  extra?: (p: T) => Record<string, unknown>,
): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: items.map((p) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [p.lng, p.lat] },
      properties: { name: p.name, ...extra?.(p) },
    })),
  };
}

export const VEHICLE_IMAGE = "vehicle-arrow";

/** The vehicle's position; with a course, drawn as an arrow turned that way. */
export function vehicleFeature(lng: number, lat: number, course: number | null): GeoJSON.Feature {
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates: [lng, lat] },
    properties: course != null ? { course } : {},
  };
}

export const ARROW_LAYOUT: SymbolLayerSpecification["layout"] = {
  "icon-image": VEHICLE_IMAGE,
  "icon-size": 0.45,
  "icon-rotate": ["get", "course"],
  "icon-rotation-alignment": "map",
  "icon-pitch-alignment": "map",
  "icon-allow-overlap": true,
  "icon-ignore-placement": true,
};

/**
 * Places on the maps (police, fire, ambulance and A&E badges, stations, the
 * Places markers) only show from street level: switched on, they were there
 * the whole time, cluttering the overview (4 Dec). Lines and roads still show.
 */
export const PLACES_MIN_ZOOM = 14;

/** Block and estate labels are kept within this of where the map is looking (labels show from zoom 14, about 2.5 km across on a phone). */
export const LABELS_NEAR_KM = 3;
/** The set is worked out again once the map has moved this far. */
export const LABELS_MOVE_KM = 1;

/**
 * The labels near a point: the map is given a few hundred, not every block
 * in the region (tens of thousands). Holding them all made MapLibre's
 * clean-up time out on a phone short of memory and Android closed the app
 * ("GeoJsonSource.finalize() timed out", emulator, 6 Dec 2026).
 */
export function labelsNear(all: GeoJSON.FeatureCollection, centre: LngLat, km = LABELS_NEAR_KM): GeoJSON.FeatureCollection {
  const [lng, lat] = centre;
  const dLat = km / 111.32;
  const dLng = km / (111.32 * Math.cos((lat * Math.PI) / 180));
  return {
    type: "FeatureCollection",
    features: all.features.filter((f) => {
      if (f.geometry.type !== "Point") return false;
      const [x, y] = f.geometry.coordinates as [number, number];
      return Math.abs(y - lat) <= dLat && Math.abs(x - lng) <= dLng;
    }),
  };
}

/** Roughly how far apart two points are, km (good enough for "has the map moved a kilometre?"). */
export function kmBetween(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * 111.32;
  const dLng = (b[0] - a[0]) * 111.32 * Math.cos((a[1] * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}
